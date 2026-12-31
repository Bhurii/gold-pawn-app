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

export async function GET(request: NextRequest) {
  const user = readSessionFromRequest(request)
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const currentMonth = getBangkokDateInputValue().slice(0, 7)
  const [year, month] = currentMonth.split('-').map(Number)
  const ownerScope = resolveFundScope(user, new URL(request.url).searchParams.get('owner_scope'))
  const data = await getOrSetMemoryCache(`api:dashboard:${ownerScope}:${currentMonth}`, 15000, async () => {
    const supabase = createAdminClient()
    let activePawnsQuery = supabase.from('pawns').select('amount, tx_status, renewed_from_id, renewal_principal_paid')
      .eq('status', 'active').in('tx_status', ['active', 'pending_redeem', 'pending_transfer'])
    let pendingPawnCountQuery = supabase.from('pawns').select('*', { count: 'exact', head: true })
      .eq('status', 'active').eq('tx_status', 'pending_transfer')
    const pendingRedeemCountQuery = supabase
      .from('redemptions')
      .select(ownerScope === 'all' ? 'id' : 'id, pawns!inner(fund_owner)', { count: 'exact', head: true })
      .eq('status', 'pending_confirm')
    let loansQuery = supabase.from('loans').select('id, remaining_principal').eq('status', 'active')
    let interestsQuery = supabase.from('interest_payments').select('amount, pawns!inner(fund_owner)')
      .or(storedDateFilter('payment_date', year, month - 1))
    let redemptionsQuery = supabase.from('redemptions').select('interest_last, pawns!inner(fund_owner)')
      .eq('status', 'confirmed').or(storedDateFilter('redeem_date', year, month - 1))
    let loanTxQuery = supabase.from('loan_transactions').select('amount, loans!inner(fund_owner)').eq('type', 'interest')
      .or(storedDateFilter('transaction_date', year, month - 1))

    activePawnsQuery = applyFundScopeFilter(activePawnsQuery, ownerScope)
    pendingPawnCountQuery = applyFundScopeFilter(pendingPawnCountQuery, ownerScope)
    loansQuery = applyFundScopeFilter(loansQuery, ownerScope)
    interestsQuery = ownerScope === 'all' ? interestsQuery : interestsQuery.eq('pawns.fund_owner', ownerScope)
    redemptionsQuery = ownerScope === 'all' ? redemptionsQuery : redemptionsQuery.eq('pawns.fund_owner', ownerScope)
    loanTxQuery = ownerScope === 'all' ? loanTxQuery : loanTxQuery.eq('loans.fund_owner', ownerScope)

    const [
      pawnsResult,
      pendingPawnsResult,
      pendingRedeemsResult,
      loansResult,
      interestsResult,
      redemptionsResult,
      loanTxnsResult,
      budgets,
    ] = await Promise.all([
      activePawnsQuery,
      pendingPawnCountQuery,
      ownerScope === 'all' ? pendingRedeemCountQuery : pendingRedeemCountQuery.eq('pawns.fund_owner', ownerScope),
      loansQuery,
      interestsQuery,
      redemptionsQuery,
      loanTxQuery,
      loadBudgetState(),
    ])

    const queryError = [
      pawnsResult.error,
      pendingPawnsResult.error,
      pendingRedeemsResult.error,
      loansResult.error,
      interestsResult.error,
      redemptionsResult.error,
      loanTxnsResult.error,
    ].find(Boolean)

    if (queryError) throw queryError

    const pawns = pawnsResult.data || []
    const principal = summarizePawnPrincipal(pawns)
    const pendingRedeemsCount = pendingRedeemsResult.count
    const loans = loansResult.data
    const interests = interestsResult.data
    const redemptions = redemptionsResult.data
    const loanTxns = loanTxnsResult.data

    const monthInterest =
      (interests || []).reduce((sum, item) => sum + Number(item.amount || 0), 0)
      + (redemptions || []).reduce((sum, item) => sum + Number(item.interest_last || 0), 0)
      + (loanTxns || []).reduce((sum, item) => sum + Number(item.amount || 0), 0)

    return {
      budget: getBudgetForScope(budgets, ownerScope),
      activePawns: principal.count,
      activeAmount: principal.amount,
      pendingTopupAmount: principal.pendingTopups,
      activeLoans: (loans || []).length,
      loanAmount: (loans || []).reduce((sum, loan) => sum + Number(loan.remaining_principal || 0), 0),
      monthInterest,
      pendingPawnsCount: pendingPawnsResult.count || 0,
      pendingRedeemsCount: pendingRedeemsCount || 0,
    }
  })

  return NextResponse.json({ ...data, user })
}
