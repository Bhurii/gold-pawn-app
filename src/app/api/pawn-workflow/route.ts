import { NextRequest, NextResponse } from 'next/server'
import { isReservedDocumentReference } from '@/lib/server/r2-document-key'
import { pawnTicketPilotEnabled } from '@/lib/server/pawn-ticket-pilot'
import { createAdminClient } from '@/lib/server/admin'
import { readSessionFromRequest } from '@/lib/server/app-session'
import { createNotificationAction } from '@/lib/notification-meta'
import { getNotificationRecipientsForFundOwner, isFundOwnerKey, type FundOwnerKey } from '@/lib/fund-owner'
import { canAccessFundOwner } from '@/lib/server/fund-access'
import { deleteMemoryCacheByPrefix } from '@/lib/server/memory-cache'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function unauthorized() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 })
}

function invalidatePawnSummaries() {
  deleteMemoryCacheByPrefix('api:dashboard:')
  deleteMemoryCacheByPrefix('api:report-summary:')
}

function ensureString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(field)
  }
  return value.trim()
}

function ensureNumber(value: unknown, field: string) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    throw new Error(field)
  }
  return parsed
}

function ownerFromValue(value: unknown, fallback: FundOwnerKey = 'tony') {
  return typeof value === 'string' && isFundOwnerKey(value) ? value : fallback
}

async function getAuthorizedPawn(
  supabase: ReturnType<typeof createAdminClient>,
  user: NonNullable<ReturnType<typeof readSessionFromRequest>>,
  pawnId: string,
) {
  const { data, error } = await supabase
    .from('pawns')
    .select('id, ticket_no, fund_owner, renewed_from_id, renewal_principal_paid')
    .eq('id', pawnId)
    .maybeSingle()

  if (error) throw error
  if (!data || !canAccessFundOwner(user, data.fund_owner)) return null
  return data
}

export async function POST(request: NextRequest) {
  const user = readSessionFromRequest(request)
  if (!user) return unauthorized()

  const body = await request.json().catch(() => null)
  const action = typeof body?.action === 'string' ? body.action : ''
  const supabase = createAdminClient()

  try {
    if (user.role !== 'owner' && user.role !== 'agent') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    if ([body?.slip_url, body?.pawn_slip_url, body?.transfer_slip_url, body?.new_ticket_url, body?.transfer_url]
      .some(isReservedDocumentReference)) return badRequest('Invalid document reference')

    if (action === 'create_pawn') {
      const ticketNo = ensureString(body.ticket_no, 'Missing ticket_no')
      const pawnDate = ensureString(body.pawn_date, 'Missing pawn_date')
      const amount = ensureNumber(body.amount, 'Invalid amount')
      const fundOwner = ownerFromValue(body.fund_owner, user.user_key)
      if (!canAccessFundOwner(user, fundOwner)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      const pawnSlipUrl = typeof body.pawn_slip_url === 'string' ? body.pawn_slip_url : ''

      const { data: pawnId, error } = await supabase.rpc('create_pawn_with_notification', {
        p_payload: {
          ticket_no: ticketNo,
          pawn_date: pawnDate,
          amount,
          fund_owner: fundOwner,
          pawn_slip_url: pawnSlipUrl,
          notification_message: `มีรายการรับจำนำใหม่ ตั๋ว #${ticketNo} ฿${amount.toLocaleString('th-TH')} ของ${fundOwner} รอโอนเงิน`,
          action_path: '/pawns',
          notification_recipients: getNotificationRecipientsForFundOwner(fundOwner).join(','),
        },
      })
      if (error) throw error

      return NextResponse.json({ ok: true, pawnId })
    }

    if (action === 'renew') {
      const pawnId = ensureString(body.pawn_id, 'Missing pawn_id')
      const newTicketNo = ensureString(body.new_ticket_no, 'Missing new_ticket_no')
      const newDate = ensureString(body.new_date, 'Missing new_date')
      const newAmount = ensureNumber(body.new_amount, 'Invalid new_amount')
      const interest = ensureNumber(body.interest, 'Invalid interest')
      const principalPaid = ensureNumber(body.principal_paid, 'Invalid principal_paid')
      const pawn = await getAuthorizedPawn(supabase, user, pawnId)
      if (!pawn) return NextResponse.json({ error: 'Pawn not found' }, { status: 404 })
      const fundOwner = pawn.fund_owner as FundOwnerKey
      const newTicketUrl = typeof body.new_ticket_url === 'string' ? body.new_ticket_url : ''
      const transferUrl = typeof body.transfer_url === 'string' ? body.transfer_url : ''

      const { data: newPawnId, error } = await supabase.rpc('renew_pawn_atomically', {
        p_payload: {
          pawn_id: pawnId,
          new_ticket_no: newTicketNo,
          new_date: newDate,
          new_amount: newAmount,
          interest,
          principal_paid: principalPaid,
          new_ticket_url: newTicketUrl,
          transfer_url: transferUrl,
          notification_message: `ลดต้นตั๋ว #${pawn.ticket_no} -> ตั๋วใหม่ #${newTicketNo} ยอด ฿${newAmount.toLocaleString('th-TH')}`,
          action_path: '/pawns',
          notification_recipients: getNotificationRecipientsForFundOwner(fundOwner).join(','),
        },
      })
      if (error) throw error

      invalidatePawnSummaries()
      return NextResponse.json({ ok: true, pawnId: newPawnId })
    }

    if (action === 'topup') {
      const pawnId = ensureString(body.pawn_id, 'Missing pawn_id')
      const newTicketNo = ensureString(body.new_ticket_no, 'Missing new_ticket_no')
      const newDate = ensureString(body.new_date, 'Missing new_date')
      const newAmount = ensureNumber(body.new_amount, 'Invalid new_amount')
      const interest = ensureNumber(body.interest, 'Invalid interest')
      const topupAmount = ensureNumber(body.topup_amount, 'Invalid topup_amount')
      const pawn = await getAuthorizedPawn(supabase, user, pawnId)
      if (!pawn) return NextResponse.json({ error: 'Pawn not found' }, { status: 404 })
      const fundOwner = pawn.fund_owner as FundOwnerKey
      const newTicketUrl = typeof body.new_ticket_url === 'string' ? body.new_ticket_url : ''
      const transferUrl = typeof body.transfer_url === 'string' ? body.transfer_url : ''

      const { data: newPawnId, error } = await supabase.rpc('topup_pawn_atomically', {
        p_payload: {
          pawn_id: pawnId,
          new_ticket_no: newTicketNo,
          new_date: newDate,
          new_amount: newAmount,
          interest,
          topup_amount: topupAmount,
          new_ticket_url: newTicketUrl,
          transfer_url: transferUrl,
          notification_message: `เพิ่มยอดตั๋ว #${pawn.ticket_no} -> ตั๋วใหม่ #${newTicketNo} ยอด ฿${newAmount.toLocaleString('th-TH')} รอโอนเงิน ฿${topupAmount.toLocaleString('th-TH')}`,
          action_path: '/pawns',
          notification_recipients: getNotificationRecipientsForFundOwner(fundOwner).join(','),
        },
      })
      if (error) throw error

      invalidatePawnSummaries()
      return NextResponse.json({ ok: true, pawnId: newPawnId })
    }

    if (action === 'redeem') {
      const pawnId = ensureString(body.pawn_id, 'Missing pawn_id')
      const pawn = await getAuthorizedPawn(supabase, user, pawnId)
      if (!pawn) return NextResponse.json({ error: 'Pawn not found' }, { status: 404 })
      const fundOwner = pawn.fund_owner as FundOwnerKey
      const redeemDate = ensureString(body.redeem_date, 'Missing redeem_date')
      const interestLast = ensureNumber(body.interest_last, 'Invalid interest_last')
      const interestTotal = ensureNumber(body.interest_total, 'Invalid interest_total')
      const totalReturn = ensureNumber(body.total_return, 'Invalid total_return')
      const pawnSlipUrl = typeof body.pawn_slip_url === 'string' ? body.pawn_slip_url : ''
      const transferSlipUrl = typeof body.transfer_slip_url === 'string' ? body.transfer_slip_url : ''
      const redemptionRemark = typeof body.remark === 'string' ? body.remark.trim() : ''
      if (redemptionRemark.length > 1000) {
        return badRequest('หมายเหตุต้องไม่เกิน 1,000 ตัวอักษร')
      }

      const { data: redemptionId, error } = await supabase.rpc('request_pawn_redemption_atomically', {
        p_payload: {
          pawn_id: pawnId,
          redeem_date: redeemDate,
          interest_last: interestLast,
          interest_total: interestTotal,
          total_return: totalReturn,
          pawn_slip_url: pawnSlipUrl,
          transfer_slip_url: transferSlipUrl,
          remark: redemptionRemark,
          notification_message: `มีรายการไถ่ถอน ตั๋ว #${pawn.ticket_no} ดอกงวดสุดท้าย ฿${interestLast.toLocaleString('th-TH')} รอยืนยัน`,
          notification_recipients: getNotificationRecipientsForFundOwner(fundOwner).join(','),
        },
      })
      if (error) throw error

      invalidatePawnSummaries()
      return NextResponse.json({ ok: true, redemptionId })
    }

    if (action === 'confirm_redeem') {
      const redemptionId = ensureString(body.redemption_id, 'Missing redemption_id')
      const pawnId = ensureString(body.pawn_id, 'Missing pawn_id')
      const pawn = await getAuthorizedPawn(supabase, user, pawnId)
      if (!pawn) return NextResponse.json({ error: 'Pawn not found' }, { status: 404 })
      const { data: redemption, error: lookupError } = await supabase
        .from('redemptions')
        .select('id, pawn_id')
        .eq('id', redemptionId)
        .maybeSingle()
      if (lookupError) throw lookupError
      if (!redemption || redemption.pawn_id !== pawn.id) {
        return NextResponse.json({ error: 'Redemption not found' }, { status: 404 })
      }
      const ticketNo = pawn.ticket_no
      const fundOwner = pawn.fund_owner as FundOwnerKey

      const { error } = await supabase.rpc('confirm_pawn_redemption_atomically', {
        p_payload: {
          pawn_id: pawnId,
          redemption_id: redemptionId,
          notification_message: `ยืนยันไถ่ถอนตั๋ว #${ticketNo} แล้ว`,
          action_url: createNotificationAction(`/pawns/${pawnId}`, [...getNotificationRecipientsForFundOwner(fundOwner)]),
        },
      })
      if (error) throw error

      invalidatePawnSummaries()
      return NextResponse.json({ ok: true })
    }

    if (action === 'upload_pawn_slip') {
      const pawnId = ensureString(body.pawn_id, 'Missing pawn_id')
      const slipUrl = ensureString(body.slip_url, 'Missing slip_url')
      const pawn = await getAuthorizedPawn(supabase, user, pawnId)
      if (!pawn) return NextResponse.json({ error: 'Pawn not found' }, { status: 404 })
      if (pawnTicketPilotEnabled(pawnId)) {
        return NextResponse.json({ error: 'Reload the ticket to open the document upload pilot' }, { status: 409 })
      }
      const { error } = await supabase.from('pawns').update({ pawn_slip_url: slipUrl }).eq('id', pawnId)
      if (error) throw error
      return NextResponse.json({ ok: true })
    }

    if (action === 'upload_interest_slip') {
      const interestId = ensureString(body.interest_id, 'Missing interest_id')
      const slipUrl = ensureString(body.slip_url, 'Missing slip_url')
      const { data: payment, error: lookupError } = await supabase
        .from('interest_payments')
        .select('id, pawn_id')
        .eq('id', interestId)
        .maybeSingle()
      if (lookupError) throw lookupError
      if (!payment || !await getAuthorizedPawn(supabase, user, payment.pawn_id)) {
        return NextResponse.json({ error: 'Interest payment not found' }, { status: 404 })
      }
      const { error } = await supabase.from('interest_payments').update({ slip_url: slipUrl }).eq('id', interestId)
      if (error) throw error
      return NextResponse.json({ ok: true })
    }

    if (action === 'upload_redemption_slip') {
      const redemptionId = ensureString(body.redemption_id, 'Missing redemption_id')
      const column = body.column === 'pawn_slip_url' || body.column === 'transfer_slip_url' ? body.column : null
      const slipUrl = ensureString(body.slip_url, 'Missing slip_url')
      if (!column) return badRequest('Invalid column')
      const { data: redemption, error: lookupError } = await supabase
        .from('redemptions')
        .select('id, pawn_id')
        .eq('id', redemptionId)
        .maybeSingle()
      if (lookupError) throw lookupError
      if (!redemption || !await getAuthorizedPawn(supabase, user, redemption.pawn_id)) {
        return NextResponse.json({ error: 'Redemption not found' }, { status: 404 })
      }
      const { error } = await supabase.from('redemptions').update({ [column]: slipUrl }).eq('id', redemptionId)
      if (error) throw error
      return NextResponse.json({ ok: true })
    }

    if (action === 'confirm_transfer' || action === 'bypass_cash' || action === 'bypass_prepaid') {
      const pawnId = ensureString(body.pawn_id, 'Missing pawn_id')
      const pawn = await getAuthorizedPawn(supabase, user, pawnId)
      if (!pawn) return NextResponse.json({ error: 'Pawn not found' }, { status: 404 })
      const ticketNo = pawn.ticket_no
      const fundOwner = pawn.fund_owner as FundOwnerKey
      const direction = body.direction === 'mom_to_me' ? 'mom_to_me' : 'me_to_mom'
      const transferAmount = action === 'confirm_transfer' ? ensureNumber(body.amount, 'Invalid amount') : null
      if (transferAmount !== null && transferAmount < 0) return badRequest('Invalid amount')

      let slipUrl: string | null = null
      if (action === 'confirm_transfer') {
        if (body.reuse_saved_proof === true) {
          if (!pawn.renewed_from_id || Number(pawn.renewal_principal_paid) >= 0 || direction !== 'mom_to_me'
              || transferAmount !== -Number(pawn.renewal_principal_paid)) return badRequest('Invalid saved top-up proof')
          const { data: proof, error: proofError } = await supabase
            .from('transfer_slips')
            .select('slip_url')
            .eq('pawn_id', pawnId)
            .eq('direction', direction)
            .eq('amount', transferAmount)
            .maybeSingle()
          if (proofError) throw proofError
          if (!proof?.slip_url) return NextResponse.json({ error: 'Saved top-up proof not found' }, { status: 409 })
          slipUrl = proof.slip_url
        } else {
          slipUrl = ensureString(body.slip_url, 'Missing slip_url')
        }
      }

      const message = action === 'confirm_transfer'
        ? `อัปสลิปโอนเงินแล้ว ตั๋ว #${ticketNo}`
        : action === 'bypass_cash'
          ? `เคลียร์เงินสดแล้ว ตั๋ว #${ticketNo}`
          : `ฝากเงินล่วงหน้าแล้ว ตั๋ว #${ticketNo}`

      const { error } = await supabase.rpc('confirm_pawn_transfer_atomically', {
        p_payload: {
          action,
          pawn_id: pawnId,
          direction,
          slip_url: slipUrl,
          amount: transferAmount,
          notification_message: message,
          action_url: createNotificationAction(`/pawns/${pawnId}`, [...getNotificationRecipientsForFundOwner(fundOwner)]),
        },
      })
      if (error) throw error

      invalidatePawnSummaries()
      return NextResponse.json({ ok: true })
    }

    return badRequest('Unsupported action')
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Request failed' }, { status: 500 })
  }
}
