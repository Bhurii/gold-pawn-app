'use client'

export async function uploadPilotPawnTicket(pawnId: string, userKey: string, file: File) {
  if (file.size > 4 * 1024 * 1024) {
    throw new Error('รูปสำหรับการทดลองต้องมีขนาดไม่เกิน 4 MiB')
  }

  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const cacheKey = 'pawn-ticket-r2-intent:v1:' + userKey + ':' + pawnId
  const last = sessionStorage.getItem(cacheKey)
  const intent = last?.startsWith(sha256 + ':') ? last.slice(sha256.length + 1) : crypto.randomUUID()
  sessionStorage.setItem(cacheKey, sha256 + ':' + intent)

  const response = await fetch('/api/pawns/' + encodeURIComponent(pawnId) + '/ticket-document', {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'Idempotency-Key': intent },
    body: file,
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    if (payload.code === 'conflict' && sessionStorage.getItem(cacheKey) === sha256 + ':' + intent) {
      sessionStorage.removeItem(cacheKey)
    }
    throw new Error(typeof payload.error === 'string' ? payload.error : 'บันทึกรูปตั๋วไม่สำเร็จ')
  }
  return intent
}
