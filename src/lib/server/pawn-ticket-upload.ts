import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import type { SessionUser } from '@/lib/server/app-session'
import type { createAdminClient } from '@/lib/server/admin'
import { getR2DocumentStorage, prepareR2DocumentUpload, R2DocumentError } from '@/lib/server/r2-document-storage'
import { r2DocumentReference } from '@/lib/server/r2-document-key'

type Admin = ReturnType<typeof createAdminClient>
type Pawn = { id: string; fund_owner: string; pawn_slip_url: string | null }

export const MAX_PILOT_UPLOAD_BYTES = 4 * 1024 * 1024

export class PawnTicketUploadError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

function conflict() {
  return new PawnTicketUploadError(409, 'conflict', 'The ticket document changed. Reload the ticket and select the image again.')
}

export async function readPawnTicketUpload(request: Request) {
  const advertisedSize = Number(request.headers.get('content-length'))
  const oversized = () => new PawnTicketUploadError(413, 'too_large', 'The pilot accepts images up to 4 MiB.')
  if (advertisedSize > MAX_PILOT_UPLOAD_BYTES) throw oversized()

  const requestedMime = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const mime = requestedMime === 'application/octet-stream' ? undefined : requestedMime
  if (mime && !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    throw new PawnTicketUploadError(415, 'unsupported_image', 'Select a JPEG, PNG, or WebP image. Convert HEIC or HEIF to JPEG for this pilot.')
  }

  const reader = request.body?.getReader()
  if (!reader) throw new PawnTicketUploadError(400, 'missing_image', 'Select an image to upload.')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_PILOT_UPLOAD_BYTES) {
        await reader.cancel().catch(() => undefined)
        throw oversized()
      }
      chunks.push(value)
    }
  } catch (error) {
    if (error instanceof PawnTicketUploadError) throw error
    throw new PawnTicketUploadError(400, 'interrupted', 'Upload interrupted. Select the same image to retry.')
  } finally {
    reader.releaseLock()
  }
  return prepareR2DocumentUpload(Buffer.concat(chunks, size), mime)
}

export async function uploadPawnTicket(
  supabase: Admin,
  user: SessionUser,
  pawn: Pawn,
  id: string,
  document: Awaited<ReturnType<typeof readPawnTicketUpload>>,
) {
  const objectKey = 'documents/v1/' + randomUUID() + '.' + document.extension

  const { error: reserveError } = await supabase.from('pawn_ticket_uploads').insert({
    id, pawn_id: pawn.id, actor_id: user.id, actor_key: user.user_key,
    fund_owner: pawn.fund_owner, previous_reference: pawn.pawn_slip_url,
    object_key: objectKey, sha256: document.sha256, mime: document.mime, byte_size: document.bytes.length,
  })
  if (reserveError && reserveError.code !== '23505') throw reserveError

  const { data: upload, error: lookupError } = await supabase
    .from('pawn_ticket_uploads')
    .select('pawn_id, actor_id, actor_key, fund_owner, previous_reference, object_key, sha256, mime, byte_size, verified_at, attached_at')
    .eq('id', id)
    .maybeSingle()
  if (lookupError) throw lookupError
  if (!upload || upload.pawn_id !== pawn.id || upload.actor_id !== user.id ||
      upload.actor_key !== user.user_key || upload.fund_owner !== pawn.fund_owner ||
      upload.sha256 !== document.sha256 || upload.byte_size !== document.bytes.length ||
      upload.mime !== document.mime) throw conflict()

  const reference = r2DocumentReference(upload.object_key)
  async function confirmCurrentAttachment() {
    const { data: current, error } = await supabase.from('pawns')
      .select('pawn_slip_url').eq('id', pawn.id).eq('fund_owner', pawn.fund_owner).maybeSingle()
    if (error) throw error
    if (current?.pawn_slip_url !== reference) throw conflict()
  }

  if (upload.attached_at) return confirmCurrentAttachment()
  if (pawn.pawn_slip_url !== upload.previous_reference) throw conflict()

  const storage = getR2DocumentStorage()
  if (!upload.verified_at) {
    try {
      await storage.uploadPrepared(document, upload.object_key)
    } catch (error) {
      // The initial PUT or another request may already have committed this key.
      if (!(error instanceof R2DocumentError) || error.code !== 'conflict') throw error
    }
  }

  const stored = await storage.open(upload.object_key)
  if (!stored) throw new R2DocumentError('unavailable')
  const bytes = Buffer.from(await stored.arrayBuffer())
  if (stored.headers.get('Content-Type') !== document.mime || bytes.length !== document.bytes.length ||
      createHash('sha256').update(bytes).digest('hex') !== document.sha256) throw conflict()

  if (!upload.verified_at) {
    const { error: verifyError } = await supabase.from('pawn_ticket_uploads')
      .update({ verified_at: new Date().toISOString() })
      .eq('id', id).is('verified_at', null)
    if (verifyError) throw verifyError
  }

  const attachment = supabase.from('pawns')
    .update({ pawn_slip_url: reference }).eq('id', pawn.id).eq('fund_owner', pawn.fund_owner)
  const guarded = upload.previous_reference === null
    ? attachment.is('pawn_slip_url', null)
    : attachment.eq('pawn_slip_url', upload.previous_reference)
  const { data: saved, error: attachError } = await guarded.select('id').maybeSingle()
  if (attachError) throw attachError
  if (!saved) await confirmCurrentAttachment()
}
