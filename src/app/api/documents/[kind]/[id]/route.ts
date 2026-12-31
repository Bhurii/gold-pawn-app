import { NextRequest } from 'next/server'
import { readSessionFromRequest } from '@/lib/server/app-session'
import { openAuthorizedDocument } from '@/lib/server/document-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Vary': 'Cookie',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
}
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/avif', 'image/gif'])

export async function GET(request: NextRequest, context: { params: Promise<{ kind: string; id: string }> }) {
  const user = readSessionFromRequest(request)
  if (!user) return new Response(null, { status: 401, headers: PRIVATE_HEADERS })

  try {
    const { kind, id } = await context.params
    const document = await openAuthorizedDocument(user, kind, id)
    if (!document) return new Response(null, { status: 404, headers: PRIVATE_HEADERS })

    const mime = document.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() ?? ''
    const isImage = IMAGE_TYPES.has(mime)
    return new Response(document.body, {
      headers: {
        ...PRIVATE_HEADERS,
        'Content-Type': isImage ? mime : 'application/octet-stream',
        'Content-Disposition': !isImage || request.nextUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline',
      },
    })
  } catch {
    return new Response(null, { status: 502, headers: PRIVATE_HEADERS })
  }
}
