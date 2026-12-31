import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/server/admin'
import { readSessionFromRequest } from '@/lib/server/app-session'
import { canAccessFundOwner, canMutateFinancialRecords } from '@/lib/server/fund-access'
import { pawnTicketPilotEnabled } from '@/lib/server/pawn-ticket-pilot'
import { PawnTicketUploadError, readPawnTicketUpload, uploadPawnTicket } from '@/lib/server/pawn-ticket-upload'
import { R2DocumentError } from '@/lib/server/r2-document-storage'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function result(status: number, body: object) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = readSessionFromRequest(request)
  if (!user) return result(401, { error: 'Unauthorized' })
  if (!canMutateFinancialRecords(user)) return result(403, { error: 'Forbidden' })

  const { id } = await context.params
  if (!UUID.test(id) || !pawnTicketPilotEnabled(id)) return result(404, { error: 'Upload pilot unavailable for this ticket' })
  const intent = request.headers.get('Idempotency-Key')
  if (!intent || !UUID.test(intent)) return result(400, { error: 'An upload request ID is required' })

  try {
    const supabase = createAdminClient()
    const { data: pawn, error } = await supabase.from('pawns').select('id, fund_owner, pawn_slip_url').eq('id', id).maybeSingle()
    if (error) throw error
    if (!pawn || !canAccessFundOwner(user, pawn.fund_owner)) return result(404, { error: 'Pawn not found' })

    const document = await readPawnTicketUpload(request)
    await uploadPawnTicket(supabase, user, pawn, intent, document)
    return result(200, { ok: true })
  } catch (error) {
    if (error instanceof PawnTicketUploadError) return result(error.status, { code: error.code, error: error.message })
    if (error instanceof R2DocumentError && error.code === 'invalid-file') return result(415, { error: error.message })
    return result(503, { error: 'Could not attach the document. Select the same image to retry.' })
  }
}
