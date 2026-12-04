import type { FundOwnerKey } from '@/lib/fund-owner'
import { canViewAllFunds, getAccessibleFundOwners, getDefaultFundScope, isFundOwnerKey } from '@/lib/fund-owner'
import type { SessionUser } from '@/lib/server/app-session'

export type FundScope = FundOwnerKey | 'all'

export function resolveFundScope(user: SessionUser, requested: string | null): FundScope {
  if (requested === 'all' && canViewAllFunds(user)) return 'all'
  if (isFundOwnerKey(requested) && getAccessibleFundOwners(user).includes(requested)) return requested
  return getDefaultFundScope(user)
}

export function canAccessFundOwner(user: SessionUser, owner: string | null | undefined) {
  return Boolean(owner && isFundOwnerKey(owner) && getAccessibleFundOwners(user).includes(owner))
}

export function canMutateFinancialRecords(user: SessionUser) {
  return user.role === 'owner' || user.role === 'agent'
}

type FundFilterBuilder = {
  eq(column: string, value: FundOwnerKey): FundFilterBuilder
}

export function applyFundScopeFilter<TBuilder>(
  query: TBuilder,
  scope: FundScope,
  column = 'fund_owner',
) {
  if (scope === 'all') return query
  return (query as unknown as FundFilterBuilder).eq(column, scope) as TBuilder
}
