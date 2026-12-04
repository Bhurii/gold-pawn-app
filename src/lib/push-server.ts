import { sign } from 'node:crypto'
import { canReceiveNotification, parseNotificationAction } from '@/lib/notification-meta'
import { selectNotificationRows } from '@/lib/notification-store'
import type { FundOwnerKey } from '@/lib/fund-owner'
import { VAPID_PUBLIC_KEY } from '@/lib/push-config'
import { createAdminClient } from '@/lib/server/admin'
import type { SessionUser } from '@/lib/server/app-session'
import { VAPID_PRIVATE_KEY_PEM, VAPID_SUBJECT } from '@/lib/push-server-secret'

type NotificationRow = {
  id: string
  type: string
  message: string
  pawn_id?: string | null
  action_url?: string | null
  created_at: string
}

export async function getLatestPushPayloadForUser(user: SessionUser | null, endpoint?: string | null) {
  const payload = await getLatestPushPayload(endpoint)
  if (payload.tag !== 'haanthong-default' || !user) {
    return payload
  }

  const feed = await getNotificationFeed(user, 20)
  const latest = feed[0]
  if (latest) {
    return {
      title: latest.title,
      body: latest.body,
      url: latest.url,
      tag: `haanthong-${latest.type}`,
      type: latest.type,
    }
  }

  const pending = await getPendingActionFeed(user)
  const nextPending = pending[0]
  if (nextPending) {
    return {
      title: nextPending.title,
      body: nextPending.body,
      url: nextPending.url,
      tag: `haanthong-${nextPending.type}`,
      type: nextPending.type,
    }
  }

  return payload
}

export type NotificationFeedItem = {
  id: string
  type: string
  title: string
  body: string
  url: string
  created_at: string
}

export type PendingActionItem = {
  id: string
  type: 'pending_transfer' | 'pending_redeem'
  title: string
  body: string
  url: string
}

type PushSubscriptionRecord = {
  id: string
  message: string
}

type StoredSubscription = {
  endpoint: string
  expirationTime?: number | null
  keys?: {
    p256dh?: string
    auth?: string
  }
  enabled?: boolean
  updatedAt?: string
  role?: 'owner' | 'agent' | 'viewer'
  userKey?: FundOwnerKey
  userId?: string
  displayName?: string
}

const INTERNAL_NOTIFICATION_TYPES = new Set([
  'push_subscription',
  'agent_pin_config',
  'owner_pin_config',
  'phat_pin_config',
  'budget_config_tony',
  'budget_config_louise',
  'budget_config_phat',
  'ocr_model_order_config',
  'push_test_marker',
])

function supabaseServer() {
  return createAdminClient()
}

function toBase64Url(input: Buffer | string) {
  const buffer = typeof input === 'string' ? Buffer.from(input) : input
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function derToJose(signature: Buffer) {
  const rLength = signature[3]
  let r = signature.subarray(4, 4 + rLength)
  const sLengthIndex = 4 + rLength + 1
  const sLength = signature[sLengthIndex]
  let s = signature.subarray(sLengthIndex + 1, sLengthIndex + 1 + sLength)

  if (r.length > 32) r = r.subarray(r.length - 32)
  if (s.length > 32) s = s.subarray(s.length - 32)

  return Buffer.concat([
    Buffer.alloc(32 - r.length, 0),
    r,
    Buffer.alloc(32 - s.length, 0),
    s,
  ])
}

function buildAudience(endpoint: string) {
  const url = new URL(endpoint)
  return `${url.protocol}//${url.host}`
}

function buildJwt(aud: string) {
  if (!VAPID_PRIVATE_KEY_PEM) {
    throw new Error('Push private key is not configured')
  }

  const header = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  const claims = toBase64Url(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + (60 * 60 * 12),
    sub: VAPID_SUBJECT,
  }))
  const body = `${header}.${claims}`
  const signature = sign('sha256', Buffer.from(body), VAPID_PRIVATE_KEY_PEM)
  return `${body}.${toBase64Url(derToJose(signature))}`
}

async function disableSubscription(id: string, payload: StoredSubscription) {
  const supabase = supabaseServer()
  await supabase
    .from('notifications')
    .update({
      message: JSON.stringify({
        ...payload,
        enabled: false,
        updatedAt: new Date().toISOString(),
      }),
    })
    .eq('id', id)
}

function parseStoredSubscription(row: PushSubscriptionRecord): (StoredSubscription & { id: string }) | null {
  try {
    const parsed = JSON.parse(row.message) as StoredSubscription
    if (!parsed.endpoint) return null
    return {
      id: row.id,
      ...parsed,
      enabled: parsed.enabled !== false,
    }
  } catch {
    return null
  }
}

async function listSubscriptions() {
  const supabase = supabaseServer()
  const { data } = await supabase
    .from('notifications')
    .select('id,message')
    .eq('type', 'push_subscription')
    .order('created_at', { ascending: false })

  return (data || [])
    .map((row) => parseStoredSubscription(row as PushSubscriptionRecord))
    .filter((row): row is StoredSubscription & { id: string } => Boolean(row))
}

export async function upsertPushSubscription(payload: StoredSubscription) {
  const supabase = supabaseServer()
  const nextPayload = {
    ...payload,
    enabled: true,
    updatedAt: new Date().toISOString(),
  }

  const existing = (await listSubscriptions()).find((row) => row.endpoint === payload.endpoint)

  if (existing) {
    await supabase
      .from('notifications')
      .update({ message: JSON.stringify(nextPayload) })
      .eq('id', existing.id)
    return
  }

  await supabase.from('notifications').insert({
    type: 'push_subscription',
    message: JSON.stringify(nextPayload),
    is_read: true,
  })
}

export async function unsubscribePushSubscription(endpoint: string) {
  const target = (await listSubscriptions()).find((row) => row.endpoint === endpoint)
  if (!target) return
  await disableSubscription(target.id, target)
}

async function getSubscriptionRole(endpoint?: string | null) {
  if (!endpoint) return null
  const subscription = (await listSubscriptions()).find((row) => row.endpoint === endpoint && row.enabled)
  if (subscription?.userKey) return subscription.userKey
  if (subscription?.role === 'owner') return 'tony'
  if (subscription?.role === 'agent') return 'louise'
  if (subscription?.role === 'viewer') return 'phat'
  return null
}

function getNotificationTitle(type: string) {
  if (type === 'pawn_created') return 'มีการรับจำนำใหม่'
  if (type === 'redeem_pending') return 'มีรายการรอยืนยันไถ่ถอน'
  if (type === 'redeem_confirmed') return 'ยืนยันไถ่ถอนแล้ว'
  if (type === 'renewed') return 'ลดต้นสำเร็จ'
  if (type === 'topup') return 'เพิ่มยอดสำเร็จ'
  if (type === 'push_test') return 'ทดสอบแจ้งเตือน'
  if (type === 'transfer_confirmed') return 'อัปสลิปโอนเงินแล้ว'
  if (type === 'interest_paid') return 'มีการตัดดอก'
  if (type === 'bypass_cash') return 'เคลียร์ด้วยเงินสดแล้ว'
  if (type === 'bypass_prepaid') return 'บันทึกฝากเงินล่วงหน้าแล้ว'
  if (type === 'loan_created') return 'มีรายการปล่อยกู้ใหม่'
  if (type === 'loan_interest_paid') return 'มีการรับดอกสินเชื่อ'
  if (type === 'loan_principal_paid') return 'มีการตัดต้นสินเชื่อ'
  if (type === 'loan_closed') return 'ปิดสินเชื่อแล้ว'
  if (type === 'other_income_added') return 'มีรายได้ใหม่เข้าระบบ'
  return 'ห่านทองคำ'
}

async function resolveNotificationUrl(supabase: ReturnType<typeof createAdminClient>, notification: NotificationRow) {
  const meta = parseNotificationAction(notification.action_url)
  if (meta.url && meta.url !== '/') return meta.url

  if (notification.type === 'redeem_pending' && notification.pawn_id) {
    const { data: redeem } = await supabase
      .from('redemptions')
      .select('id')
      .eq('pawn_id', notification.pawn_id)
      .eq('status', 'pending_confirm')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (redeem?.id) return `/redeem/confirm/${redeem.id}`
  }

  if (notification.pawn_id) return `/pawns/${notification.pawn_id}`
  return '/'
}

export async function getNotificationFeed(user?: SessionUser | null, limit = 12) {
  const supabase = supabaseServer()
  const { data } = await selectNotificationRows(supabase, 60)

  const rows = ((data as NotificationRow[] | null) || []).filter((item) => {
    if (INTERNAL_NOTIFICATION_TYPES.has(item.type)) return false
    const meta = parseNotificationAction(item.action_url)
    return canReceiveNotification(meta.recipients, user)
  })

  return Promise.all(
    rows.slice(0, limit).map(async (item) => ({
      id: item.id,
      type: item.type,
      title: getNotificationTitle(item.type),
      body: item.message,
      url: await resolveNotificationUrl(supabase, item),
      created_at: item.created_at,
    })),
  )
}

export async function getPendingActionFeed(user?: SessionUser | null) {
  if (!user || user.user_key === 'phat') return []

  const supabase = supabaseServer()
  const pawnQuery = supabase
    .from('pawns')
    .select('id, ticket_no, amount, fund_owner')
    .eq('status', 'active')
    .eq('tx_status', 'pending_transfer')
    .order('created_at', { ascending: false })
    .limit(10)

  const redeemQuery = supabase
    .from('redemptions')
    .select('id, pawn_id, pawns(ticket_no, amount, fund_owner)')
    .eq('status', 'pending_confirm')
    .order('created_at', { ascending: false })
    .limit(10)

  if (user.user_key === 'tony') {
    pawnQuery.eq('fund_owner', 'tony')
    redeemQuery.eq('pawns.fund_owner', 'tony')
  }

  const [{ data: pendingPawns }, { data: pendingRedeems }] = await Promise.all([pawnQuery, redeemQuery])

  const pawnItems: PendingActionItem[] = ((pendingPawns as Array<{ id: string; ticket_no: string; amount: number }> | null) || []).map((pawn) => ({
    id: `pending_transfer_${pawn.id}`,
    type: 'pending_transfer',
    title: 'รายการค้าง: รอโอนเงิน',
    body: `ตั๋ว #${pawn.ticket_no} ฿${Number(pawn.amount || 0).toLocaleString('th-TH')} รออัปสลิปหรือเคลียร์รายการ`,
    url: `/pawns/${pawn.id}`,
  }))

  const redeemItems: PendingActionItem[] = (((pendingRedeems as Array<{ id: string; pawn_id: string; pawns?: { ticket_no?: string | null; amount?: number | null }[] | { ticket_no?: string | null; amount?: number | null } | null }> | null) || [])).map((redeem) => {
    const pawnRow = Array.isArray(redeem.pawns) ? redeem.pawns[0] ?? null : redeem.pawns
    return {
      id: `pending_redeem_${redeem.id}`,
      type: 'pending_redeem' as const,
      title: 'รายการค้าง: รอยืนยันไถ่ถอน',
      body: `ตั๋ว #${pawnRow?.ticket_no || '-'} รอตรวจและยืนยันการไถ่ถอน`,
      url: `/redeem/confirm/${redeem.id}`,
    }
  })

  return [...pawnItems, ...redeemItems]
}

export async function getLatestPushPayload(endpoint?: string | null) {
  const userKey = await getSubscriptionRole(endpoint)
  const feed = await getNotificationFeed(userKey ? { id: userKey, role: userKey === 'louise' ? 'agent' : userKey === 'tony' ? 'owner' : 'viewer', user_key: userKey, display_name: '', auth_type: 'pin' } : null, 20)
  const latest = feed[0]

  if (!latest) {
    return {
      title: 'ห่านทองคำ',
      body: 'มีอัปเดตใหม่ในแอป',
      url: '/',
      tag: 'haanthong-default',
    }
  }

  return {
    title: latest.title,
    body: latest.body,
    url: latest.url,
    tag: `haanthong-${latest.type}`,
    type: latest.type,
  }
}

async function sendSignal(endpoint: string) {
  const audience = buildAudience(endpoint)
  const jwt = buildJwt(audience)
  return fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `WebPush ${jwt}`,
      'Crypto-Key': `p256ecdsa=${VAPID_PUBLIC_KEY}`,
      TTL: '60',
      Urgency: 'high',
    },
  })
}

export async function dispatchPushSignals() {
  if (!VAPID_PRIVATE_KEY_PEM) {
    return { subscribed: 0, delivered: 0, disabled: true }
  }

  const subscriptions = new Map<string, StoredSubscription & { id: string }>()
  ;(await listSubscriptions()).forEach((row) => {
    if (row.enabled) subscriptions.set(row.endpoint, row)
  })

  const results = await Promise.allSettled(
    [...subscriptions.values()].map(async (subscription) => {
      const response = await sendSignal(subscription.endpoint)
      if (!response.ok && (response.status === 404 || response.status === 410)) {
        await disableSubscription(subscription.id, subscription)
      }
      return response.ok
    }),
  )

  return {
    subscribed: subscriptions.size,
    delivered: results.filter((result) => result.status === 'fulfilled' && result.value).length,
  }
}

export async function createPushTestNotification() {
  const supabase = supabaseServer()
  await supabase.from('notifications').insert({
    type: 'push_test',
    message: 'นี่คือการแจ้งเตือนทดสอบจากห่านทองคำ เปิดได้แล้วเด้งเหมือนแอปจริง',
    is_read: false,
  })
}
