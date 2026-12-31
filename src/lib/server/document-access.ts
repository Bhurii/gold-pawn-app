import 'server-only'
import { requirePublicEnv } from '@/lib/env'
import { getAccessibleFundOwners } from '@/lib/fund-owner'
import { isReservedDocumentReference, readR2DocumentKey } from '@/lib/server/r2-document-key'
import { createAdminClient } from '@/lib/server/admin'
import type { SessionUser } from '@/lib/server/app-session'

const documents = {
  'pawn-ticket': { table: 'pawns', field: 'pawn_slip_url', parent: null },
  'interest-slip': { table: 'interest_payments', field: 'slip_url', parent: 'pawns' },
  'transfer-slip': { table: 'transfer_slips', field: 'slip_url', parent: 'pawns' },
  'redemption-ticket': { table: 'redemptions', field: 'pawn_slip_url', parent: 'pawns' },
  'redemption-transfer': { table: 'redemptions', field: 'transfer_slip_url', parent: 'pawns' },
  'loan-slip': { table: 'loan_transactions', field: 'slip_url', parent: 'loans' },
} as const

type DocumentKind = keyof typeof documents
type DocumentStorage = {
  open(key: string): Promise<Response | null>
}

const LEGACY_PUBLIC_PREFIX = '/storage/v1/object/public/slips/'

function legacyObjectKey(reference: string, origin: string) {
  try {
    const url = new URL(reference)
    if (url.origin !== origin || url.username || url.password || !url.pathname.startsWith(LEGACY_PUBLIC_PREFIX)) return null
    const segments = url.pathname.slice(LEGACY_PUBLIC_PREFIX.length).split('/').map(decodeURIComponent)
    if (segments.some(segment => !segment || segment === '.' || segment === '..' || /[/\\\x00-\x1f\x7f]/.test(segment))) return null
    return segments.join('/')
  } catch {
    return null
  }
}

function supabaseDocumentStorage(origin: string): DocumentStorage {
  return {
    async open(key) {
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
      if (!serviceKey) throw new Error('Storage is not configured')
      const path = key.split('/').map(encodeURIComponent).join('/')
      const response = await fetch(origin + '/storage/v1/object/authenticated/slips/' + path, {
        headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey },
        redirect: 'error',
        cache: 'no-store',
      })
      if (response.status === 404) return null
      if (!response.ok || !response.body) throw new Error('Storage request failed')
      return response
    },
  }
}

export function documentViewUrl(kind: DocumentKind, id: string, reference: string | null | undefined) {
  return reference?.trim() ? '/api/documents/' + kind + '/' + encodeURIComponent(id) : null
}

export async function openAuthorizedDocument(user: SessionUser, kind: string, id: string) {
  if (!Object.hasOwn(documents, kind) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null

  const { table, field, parent } = documents[kind as DocumentKind]
  const selection = parent ? field + ', ' + parent + '!inner(id, fund_owner)' : field
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from(table)
    .select(selection)
    .eq('id', id)
    .in(parent ? parent + '.fund_owner' : 'fund_owner', getAccessibleFundOwners(user))
    .maybeSingle()
  if (error) throw error
  const reference = (data as Record<string, unknown> | null)?.[field]
  if (typeof reference !== 'string') return null

  if (isReservedDocumentReference(reference)) {
    const key = readR2DocumentKey(reference)
    if (!key || process.env.DOCUMENT_R2_READS_ENABLED !== 'true') return null
    // This pilot can only register pawn document references. A copied key must belong to the same pawn.
    if (parent === 'loans') return null
    const relatedPawn = (data as { pawns?: { id: string } | { id: string }[] } | null)?.pawns
    const pawnId = parent ? (Array.isArray(relatedPawn) ? relatedPawn[0]?.id : relatedPawn?.id) : id
    if (!pawnId) return null
    const { data: binding, error: bindingError } = await supabase.from('pawn_ticket_uploads')
      .select('id').eq('object_key', key).eq('pawn_id', pawnId).not('attached_at', 'is', null).maybeSingle()
    if (bindingError) throw bindingError
    if (!binding) return null
    const { getR2DocumentStorage } = await import('@/lib/server/r2-document-storage')
    return getR2DocumentStorage().open(key)
  }

  const origin = new URL(requirePublicEnv('NEXT_PUBLIC_SUPABASE_URL')).origin
  const key = legacyObjectKey(reference, origin)
  return key ? supabaseDocumentStorage(origin).open(key) : null
}
