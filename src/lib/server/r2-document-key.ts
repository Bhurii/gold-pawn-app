const R2_DOCUMENT_PREFIX = 'r2:'
const OBJECT_KEY = /^documents\/v1\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/

export function isR2DocumentKey(key: string) {
  return OBJECT_KEY.test(key)
}

export function isReservedDocumentReference(value: unknown) {
  return typeof value === 'string' && value.trimStart().startsWith(R2_DOCUMENT_PREFIX)
}

export function readR2DocumentKey(reference: string) {
  const key = reference.slice(R2_DOCUMENT_PREFIX.length)
  return reference.startsWith(R2_DOCUMENT_PREFIX) && isR2DocumentKey(key) ? key : null
}

export function r2DocumentReference(key: string) {
  if (!isR2DocumentKey(key)) throw new Error('Invalid R2 document key')
  return R2_DOCUMENT_PREFIX + key
}
