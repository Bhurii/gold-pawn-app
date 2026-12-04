import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/server/admin'
import { applyFundScopeFilter, resolveFundScope } from '@/lib/server/fund-access'
import { readSessionFromRequest } from '@/lib/server/app-session'
import { getOrSetMemoryCache } from '@/lib/server/memory-cache'
import { getBudgetForScope, loadBudgetState } from '@/lib/server/settings-store'
import { getBangkokDateInputValue } from '@/lib/utils'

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

function getMonthRange(year: number, month: number | 'all') {
  if (month === 'all') {
    return {
      firstDay: `${year}-01-01`,
      lastDay: `${year}-12-31`,
    }
  }

  return {
    firstDay: `${year}-${String(month + 1).padStart(2, '0')}-01`,
    lastDay: `${year}-${String(month + 1).padStart(2, '0')}-${String(new Date(Date.UTC(year, month + 1, 0)).getUTCDate()).padStart(2, '0')}`,
  }
}

function getStoredDateRanges(year: number, month: number | 'all') {
  return [getMonthRange(year, month), getMonthRange(year + 543, month), getMonthRange(year + 1086, month)]
}

function dateRangesFilter(column: string, ranges: Array<{ firstDay: string; lastDay: string }>) {
  return ranges
    .map((range) => `and(${column}.gte.${range.firstDay},${column}.lte.${range.lastDay})`)
    .join(',')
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
  const summaryRanges = getStoredDateRanges(year, 'all')
  const detailRanges = getStoredDateRanges(year, selectedMonth)

  const summaryCacheKey = `api:report-summary:annual:v3:${ownerScope}:${year}`
  const data = await getOrSetMemoryCache(`api:report-summary:v4:${ownerScope}:${year}:${selectedMonth}`, 60000, async () => {
    const supabase = createAdminClient()

    let interestsSummaryQuery = supabase
      .from('interest_payments')
      .select('amount, payment_date, pawns!inner(fund_owner)')
      .or(dateRangesFilter('payment_date', summaryRanges))

    let redemptionsSummaryQuery = supabase
      .from('redemptions')
      .select('interest_last, redeem_date, pawns!inner(fund_owner)')
      .or(dateRangesFilter('redeem_date', summaryRanges))

    let loanTxSummaryQuery = supabase
      .from('loan_transactions')
      .select('amount, transaction_date, loans!inner(fund_owner)')
      .eq('type', 'interest')
      .or(dateRangesFilter('transaction_date', summaryRanges))

    let interestDetailsQuery = supabase
      .from('interest_payments')
      .select('amount, payment_date, pawns!inner(ticket_no, fund_owner)')
      .or(dateRangesFilter('payment_date', detailRanges))

    let redemptionDetailsQuery = supabase
      .from('redemptions')
      .select('interest_last, redeem_date, pawns!inner(ticket_no, fund_owner)')
      .or(dateRangesFilter('redeem_date', detailRanges))

    let loanDetailsQuery = supabase
      .from('loan_transactions')
      .select('amount, transaction_date, loans!inner(borrower_name, fund_owner)')
      .eq('type', 'interest')
      .or(dateRangesFilter('transaction_date', detailRanges))

    let newPawnsQuery = supabase
      .from('pawns')
      .select('ticket_no, pawn_date, amount')
      .is('renewed_from_id', null)
      .or(dateRangesFilter('pawn_date', detailRanges))

    let pawnsQuery = supabase.from('pawns').select('amount').eq('status', 'active').eq('tx_status', 'active')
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
    const pawns = pawnsResult.data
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
        type: 'ไถ่ถอน',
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
      activePawnsAmount: (pawns || []).reduce((sum, pawn) => sum + Number(pawn.amount || 0), 0),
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
