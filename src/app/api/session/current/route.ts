import { NextRequest, NextResponse } from 'next/server'
import { readSessionFromRequest } from '@/lib/server/app-session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const user = readSessionFromRequest(request)
  return NextResponse.json({ user }, {
    status: user ? 200 : 401,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
