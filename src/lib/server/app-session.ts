import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { NextRequest, NextResponse } from 'next/server'
import type { FundOwnerKey, UserRole } from '@/lib/fund-owner'

export type SessionUserRole = UserRole
export type SessionUser = {
  id: string
  role: SessionUserRole
  user_key: FundOwnerKey
  display_name: string
  auth_type: 'email' | 'pin'
}

type SessionPayload = {
  version: 2
  user: SessionUser
  exp: number
}

export const SESSION_COOKIE_NAME = 'haanthong_session'
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14
const SESSION_ACCOUNT_KEYS = { owner: 'tony', agent: 'louise', viewer: 'phat' } as const

function getSessionSecret() {
  const secret = process.env.APP_SESSION_SECRET
  const otherKeys = [
    process.env.VAPID_PRIVATE_KEY_PEM,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  ]
  if (!secret || secret.trim() !== secret || secret.length < 32 || otherKeys.includes(secret)) return null
  return secret
}

function sign(value: string, secret: string) {
  return createHmac('sha256', secret).update(value).digest('base64url')
}

export function encodeSession(user: SessionUser) {
  const secret = getSessionSecret()
  if (!secret) throw new Error('APP_SESSION_SECRET must be a dedicated server signing secret of at least 32 characters')
  const payload: SessionPayload = {
    version: 2,
    user,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return encoded + '.' + sign(encoded, secret)
}

export function decodeSession(value?: string | null): SessionUser | null {
  if (!value) return null
  const secret = getSessionSecret()
  if (!secret) return null

  const [encoded, signature, extra] = value.split('.')
  if (!encoded || !signature || extra !== undefined || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(encoded, secret)))) return null

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload
    if (payload?.version !== 2 || !Number.isSafeInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null

    const user = payload.user
    if (!user || !Object.hasOwn(SESSION_ACCOUNT_KEYS, user.role) || SESSION_ACCOUNT_KEYS[user.role] !== user.user_key) return null
    if (typeof user.id !== 'string' || !user.id || typeof user.display_name !== 'string') return null
    if (user.auth_type !== 'pin' && (user.auth_type !== 'email' || user.role !== 'owner')) return null
    return user
  } catch {
    return null
  }
}

export function readSessionFromRequest(request: NextRequest) {
  return decodeSession(request.cookies.get(SESSION_COOKIE_NAME)?.value)
}

export function applySessionCookie(response: NextResponse, user: SessionUser) {
  response.cookies.set(SESSION_COOKIE_NAME, encodeSession(user), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  })
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  })
}
