import { getAccessibleFundOwners } from '@/lib/fund-owner'
import type { SessionUser } from '@/lib/server/app-session'
import { documentViewUrl } from '@/lib/server/document-access'
import { canAccessFundOwner } from '@/lib/server/fund-access'
import { createAdminClient } from '@/lib/server/admin'
import { selectActionAudits, type ActionAuditRow } from '@/lib/action-audit'

export type LinkPawn = {
  id?: string
  ticket_no: string
  amount: number
  pawn_date?: string
  renewal_principal_paid?: number
}

export type PawnDetailRow = {
  id: string
  ticket_no: string
  fund_owner: string
  pawn_date: string
  amount: number
  status: string
  tx_status: string
  notes: string | null
  pawn_slip_url: string | null
  renewed_from_id: string | null
  renewal_principal_paid: number | null
  renewal_interest: number | null
}

export type InterestRow = {
  id: string
  payment_date: string
  amount: number
  slip_url: string | null
  note?: string | null
}

export type RedemptionRow = {
  id: string
  redeem_date: string
  interest_total: number
  remark: string | null
  pawn_slip_url: string | null
  transfer_slip_url: string | null
}

export type TransferSlipRow = {
  id: string
  direction: string
  slip_url: string | null
  amount: number | null
  created_at: string
  confirmed_at: string | null
}

export type PawnDetailData = {
  pawn: PawnDetailRow | null
  renewedFrom: LinkPawn | null
  renewedTo: LinkPawn | null
  interests: InterestRow[]
  redemption: RedemptionRow | null
  transferSlips: TransferSlipRow[]
  audits: ActionAuditRow[]
}

async function fetchRedemption(supabase: ReturnType<typeof createAdminClient>, pawnId: string) {
  const columns = 'id, redeem_date, interest_total, pawn_slip_url, transfer_slip_url'
  const result = await supabase
    .from('redemptions').select(`${columns}, remark`).eq('pawn_id', pawnId).maybeSingle()

  if (result.error?.code !== '42703' || !result.error.message.includes('redemptions.remark')) return result

  const fallback = await supabase.from('redemptions').select(columns).eq('pawn_id', pawnId).maybeSingle()
  return { data: fallback.data ? { ...fallback.data, remark: null } : null, error: fallback.error }
}

export async function fetchPawnDetail(user: SessionUser, id: string): Promise<PawnDetailData | 'forbidden'> {
  const supabase = createAdminClient()

  const { data: pawn, error: pawnError } = await supabase
    .from('pawns')
    .select('id, ticket_no, fund_owner, pawn_date, amount, status, tx_status, notes, pawn_slip_url, renewed_from_id, renewal_principal_paid, renewal_interest')
    .eq('id', id)
    .maybeSingle()

  if (pawnError) throw pawnError
  if (!pawn) {
    return {
      pawn: null,
      renewedFrom: null,
      renewedTo: null,
      interests: [],
      redemption: null,
      transferSlips: [],
      audits: [],
    }
  }

  if (!canAccessFundOwner(user, pawn.fund_owner)) return 'forbidden'
  const accessibleFunds = getAccessibleFundOwners(user)

  const [
    { data: renewedFrom, error: renewedFromError },
    { data: renewedTo, error: renewedToError },
    { data: interests, error: interestsError },
    { data: redemption, error: redemptionError },
    { data: transferSlips, error: transferSlipsError },
    { data: audits, error: auditsError },
  ] = await Promise.all([
    pawn.renewed_from_id
      ? supabase.from('pawns').select('id, ticket_no, amount, pawn_date').eq('id', pawn.renewed_from_id).in('fund_owner', accessibleFunds).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from('pawns').select('id, ticket_no, amount, renewal_principal_paid').eq('renewed_from_id', pawn.id).in('fund_owner', accessibleFunds).maybeSingle(),
    supabase.from('interest_payments').select('id, payment_date, amount, slip_url, note').eq('pawn_id', id).order('payment_date'),
    fetchRedemption(supabase, id),
    supabase.from('transfer_slips').select('id, direction, slip_url, amount, created_at, confirmed_at').eq('pawn_id', id).order('created_at'),
    selectActionAudits(supabase, 'pawn', id),
  ])

  const firstError = renewedFromError || renewedToError || interestsError || redemptionError || transferSlipsError || auditsError
  if (firstError) throw firstError

  return {
    pawn: { ...pawn, pawn_slip_url: documentViewUrl('pawn-ticket', pawn.id, pawn.pawn_slip_url) },
    renewedFrom: renewedFrom || null,
    renewedTo: renewedTo || null,
    interests: (interests || []).map(payment => ({
      ...payment,
      slip_url: documentViewUrl('interest-slip', payment.id, payment.slip_url),
    })),
    redemption: redemption ? {
      ...redemption,
      pawn_slip_url: documentViewUrl('redemption-ticket', redemption.id, redemption.pawn_slip_url),
      transfer_slip_url: documentViewUrl('redemption-transfer', redemption.id, redemption.transfer_slip_url),
    } : null,
    transferSlips: (transferSlips || []).map(proof => ({
      ...proof,
      slip_url: documentViewUrl('transfer-slip', proof.id, proof.slip_url),
    })),
    audits: audits || [],
  }
}
