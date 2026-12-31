import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/server/admin'
import { applyFundScopeFilter, resolveFundScope } from '@/lib/server/fund-access'
import { readSessionFromRequest } from '@/lib/server/app-session'
import { getOrSetMemoryCache } from '@/lib/server/memory-cache'
import { storedDateFilter } from '@/lib/server/reporting-dates'
import { getBudgetForScope, loadBudgetState } from '@/lib/server/settings-store'
import { getBangkokDateInputValue } from '@/lib/utils'
import { summarizePawnPrincipal } from '@/lib/pawn-principal'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function relationFirst<T>(value: T | T[] | null | undefined) {
  if (Array.isArray(value)) return value[0]
  return value || null
}

function parseMonth(value: string | null) {
  if (value === 'all') return 'all' as const
  const month = Number(value)
  return Number.isInteger(month) && month >= 0 && month <= 11
    ? month
    : Number(getBangkokDateInputValue().slice(5, 7)) - 1
}

export async function GET(request: NextRequest) {
  const user = readSessionFromRequest(request)
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const url = new URL(request.url)
  const year = Number(url.searchParams.get('year'))
  if (!Number.isInteger(year) || year < 2024 || year > 2100) {
    return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
  }

  const ownerScope = resolveFundScope(user, url.searchParams.get('owner_scope'))
  const selectedMonth = parseMonth(url.searchParams.get('month'))

  const summaryCacheKey = `api:report-summary:annual:v3:${ownerScope}:${year}`
  const data = await getOrSetMemoryCache(`api:report-summary:v4:${ownerScope}:${year}:${selectedMonth}`, 60000, async () => {
    const supabase = createAdminClient()

    let interestsSummaryQuery = supabase
      .from('interest_payments')
      .select('amount, payment_date, pawns!inner(fund_owner)')
      .or(storedDateFilter('payment_date', year, 'all'))

    let redemptionsSummaryQuery = supabase
      .from('redemptions')
      .select('interest_last, redeem_date, pawns!inner(fund_owner)')
      .eq('status', 'confirmed')
      .or(storedDateFilter('redeem_date', year, 'all'))

    let loanTxSummaryQuery = supabase
      .from('loan_transactions')
      .select('amount, transaction_date, loans!inner(fund_owner)')
      .eq('type', 'interest')
      .or(storedDateFilter('transaction_date', year, 'all'))

    let interestDetailsQuery = supabase
      .from('interest_payments')
      .select('amount, payment_date, pawns!inner(ticket_no, fund_owner)')
      .or(storedDateFilter('payment_date', year, selectedMonth))

    let redemptionDetailsQuery = supabase
      .from('redemptions')
      .select('interest_last, redeem_date, pawns!inner(ticket_no, fund_owner)')
      .eq('status', 'confirmed')
      .or(storedDateFilter('redeem_date', year, selectedMonth))

    let loanDetailsQuery = supabase
      .from('loan_transactions')
      .select('amount, transaction_date, loans!inner(borrower_name, fund_owner)')
      .eq('type', 'interest')
      .or(storedDateFilter('transaction_date', year, selectedMonth))

    let newPawnsQuery = supabase
      .from('pawns')
      .select('ticket_no, pawn_date, amount')
      .is('renewed_from_id', null)
      .or('tx_status.is.null,tx_status.neq.pending_transfer')
      .or(storedDateFilter('pawn_date', year, selectedMonth))

    let pawnsQuery = supabase.from('pawns').select('amount, tx_status, renewed_from_id, renewal_principal_paid')
      .eq('status', 'active').in('tx_status', ['active', 'pending_redeem', 'pending_transfer'])
    let loansQuery = supabase.from('loans').select('remaining_principal').eq('status', 'active')

    if (ownerScope !== 'all') {
      interestsSummaryQuery = interestsSummaryQuery.eq('pawns.fund_owner', ownerScope)
      redemptionsSummaryQuery = redemptionsSummaryQuery.eq('pawns.fund_owner', ownerScope)
      loanTxSummaryQuery = loanTxSummaryQuery.eq('loans.fund_owner', ownerScope)
      interestDetailsQuery = interestDetailsQuery.eq('pawns.fund_owner', ownerScope)
      redemptionDetailsQuery = redemptionDetailsQuery.eq('pawns.fund_owner', ownerScope)
      loanDetailsQuery = loanDetailsQuery.eq('loans.fund_owner', ownerScope)
      newPawnsQuery = newPawnsQuery.eq('fund_owner', ownerScope)
      pawnsQuery = applyFundScopeFilter(pawnsQuery, ownerScope)
      loansQuery = applyFundScopeFilter(loansQuery, ownerScope)
    }

    const summaryPromise = getOrSetMemoryCache(
      summaryCacheKey,
      60000,
      async () => {
        const [interestsResult, redemptionsResult, loanTransactionsResult] = await Promise.all([
          interestsSummaryQuery,
          redemptionsSummaryQuery,
          loanTxSummaryQuery,
        ])

        if (interestsResult.error) throw interestsResult.error
        if (redemptionsResult.error) throw redemptionsResult.error
        if (loanTransactionsResult.error) throw loanTransactionsResult.error

        return [
          interestsResult.data || [],
          redemptionsResult.data || [],
          loanTransactionsResult.data || [],
        ] as const
      },
    )

    const [summaryRows, detailResults] = await Promise.all([
      summaryPromise,
      Promise.all([
        interestDetailsQuery,
        redemptionDetailsQuery,
        loanDetailsQuery,
        newPawnsQuery,
        pawnsQuery,
        loansQuery,
        loadBudgetState(),
      ]),
    ])

    const [interestsSummary, redemptionsSummary, loanTxSummary] = summaryRows
    const [
      interestDetailsResult,
      redemptionDetailsResult,
      loanDetailsResult,
      newPawnsResult,
      pawnsResult,
      loansResult,
      budgets,
    ] = detailResults

    const detailError = [
      interestDetailsResult.error,
      redemptionDetailsResult.error,
      loanDetailsResult.error,
      newPawnsResult.error,
      pawnsResult.error,
      loansResult.error,
    ].find(Boolean)

    if (detailError) throw detailError

    const interestDetails = interestDetailsResult.data
    const redemptionDetails = redemptionDetailsResult.data
    const loanDetailRows = loanDetailsResult.data
    const newPawns = newPawnsResult.data
    const principal = summarizePawnPrincipal(pawnsResult.data || [])
    const loans = loansResult.data

    const monthlyData = Array.from({ length: 12 }, () => 0)
    const pawnDetails: Array<{ ticket?: string; amount: number; date: string; type: string }> = []
    const loanDetails: Array<{ name?: string; amount: number; date: string }> = []

    for (const interest of interestsSummary || []) {
      const month = new Date(`${interest.payment_date}T00:00:00`).getMonth()
      monthlyData[month] += Number(interest.amount || 0)
    }

    for (const redemption of redemptionsSummary || []) {
      const month = new Date(`${redemption.redeem_date}T00:00:00`).getMonth()
      monthlyData[month] += Number(redemption.interest_last || 0)
    }

    for (const txn of loanTxSummary || []) {
      const month = new Date(`${txn.transaction_date}T00:00:00`).getMonth()
      monthlyData[month] += Number(txn.amount || 0)
    }

    for (const interest of interestDetails || []) {
      pawnDetails.push({
        ticket: relationFirst(interest.pawns)?.ticket_no,
        amount: Number(interest.amount || 0),
        date: interest.payment_date,
        type: 'ตัดดอก',
      })
    }

    for (const redemption of redemptionDetails || []) {
      pawnDetails.push({
        ticket: relationFirst(redemption.pawns)?.ticket_no,
        amount: Number(redemption.interest_last || 0),
        date: redemption.redeem_date,
        type: 'ดอกงวดสุดท้าย',
      })
    }

    for (const txn of loanDetailRows || []) {
      loanDetails.push({
        name: relationFirst(txn.loans)?.borrower_name,
        amount: Number(txn.amount || 0),
        date: txn.transaction_date,
      })
    }

    return {
      budget: getBudgetForScope(budgets, ownerScope),
      activePawnsAmount: principal.amount,
      pendingTopupAmount: principal.pendingTopups,
      activeLoansAmount: (loans || []).reduce((sum, loan) => sum + Number(loan.remaining_principal || 0), 0),
      newPawnsCount: (newPawns || []).length,
      newPawnsAmount: (newPawns || []).reduce((sum, pawn) => sum + Number(pawn.amount || 0), 0),
      newPawnDetails: (newPawns || []).map((pawn) => ({
        ticket: pawn.ticket_no,
        amount: Number(pawn.amount || 0),
        date: pawn.pawn_date,
      })).sort((a, b) => b.date.localeCompare(a.date)),
      monthlyData,
      pawnDetails: pawnDetails.sort((a, b) => b.date.localeCompare(a.date)),
      loanDetails: loanDetails.sort((a, b) => b.date.localeCompare(a.date)),
    }
  })

  return NextResponse.json(data)
}
