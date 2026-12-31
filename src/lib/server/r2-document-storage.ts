import 'server-only'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { isR2DocumentKey, r2DocumentReference } from '@/lib/server/r2-document-key'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_IMAGE_PIXELS = 24_000_000
const TIMEOUT_MS = 12_000
const IMAGE_FORMATS = {
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
} as const
const MIME_BY_EXTENSION = {
  jpg: IMAGE_FORMATS.jpeg.mime,
  png: IMAGE_FORMATS.png.mime,
  webp: IMAGE_FORMATS.webp.mime,
} as const

type StorageErrorCode = 'invalid-file' | 'invalid-key' | 'conflict' | 'unavailable' | 'integrity'

export class R2DocumentError extends Error {
  constructor(readonly code: StorageErrorCode) {
    super({
      'invalid-file': 'Provide a valid single-frame JPEG, PNG, or WebP within the document limits',
      'invalid-key': 'Invalid R2 document key',
      conflict: 'The R2 document already exists',
      unavailable: 'R2 document storage is unavailable',
      integrity: 'R2 document integrity check failed',
    }[code])
    this.name = 'R2DocumentError'
  }
}

function digest(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

function statusOf(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode
}

function mimeForKey(key: string) {
  if (!isR2DocumentKey(key)) throw new R2DocumentError('invalid-key')
  return MIME_BY_EXTENSION[key.slice(key.lastIndexOf('.') + 1) as keyof typeof MIME_BY_EXTENSION]
}

function imageSignature(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

async function validateImage(bytes: Buffer, declaredMime?: string) {
  try {
    const signature = imageSignature(bytes)
    if (!signature) throw new Error()
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: MAX_IMAGE_PIXELS })
    const { format, width, height, pages } = await image.metadata()
    if (format !== signature || !width || !height ||
        width * height > MAX_IMAGE_PIXELS || (pages ?? 1) !== 1) throw new Error()
    const file = IMAGE_FORMATS[signature]
    if (declaredMime !== undefined && declaredMime !== file.mime) throw new Error()
    // Decode the complete image to catch truncated or corrupt payloads while keeping the original bytes.
    await image.stats()
    return file
  } catch {
    throw new R2DocumentError('invalid-file')
  }
}

export async function prepareR2DocumentUpload(input: Uint8Array, mime?: string) {
  if (input.byteLength === 0 || input.byteLength > MAX_BYTES) throw new R2DocumentError('invalid-file')
  const bytes = Buffer.from(input)
  const file = await validateImage(bytes, mime)
  return { bytes, mime: file.mime, extension: file.ext, sha256: digest(bytes) }
}

type PreparedDocument = Awaited<ReturnType<typeof prepareR2DocumentUpload>>

async function verifiedBytes(stream: ReadableStream<Uint8Array>, size: number, sha256: string) {
  const reader = stream.getReader()
  const bytes = Buffer.alloc(size)
  let offset = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.byteLength > size) throw new R2DocumentError('integrity')
      bytes.set(value, offset)
      offset += value.byteLength
    }
    if (offset !== size || digest(bytes) !== sha256) throw new R2DocumentError('integrity')
    return bytes
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
}

// Only trusted server callers may upload. Persist the returned reference after authorizing its owner.
export function createR2DocumentStorage(client: S3Client, bucket: string) {
  async function uploadPrepared(document: PreparedDocument, key: string) {
    const { bytes, mime, sha256 } = document
    if (mimeForKey(key) !== mime) throw new R2DocumentError('invalid-file')

    try {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: bytes,
        ContentLength: bytes.byteLength, ContentType: mime,
        CacheControl: 'private, no-store',
        IfNoneMatch: '*',
        Metadata: { sha256 },
      }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch (error) {
      if (statusOf(error) === 409 || statusOf(error) === 412) throw new R2DocumentError('conflict')
      throw new R2DocumentError('unavailable')
    }
    return { key, reference: r2DocumentReference(key), mime, size: bytes.byteLength, sha256 }
  }

  return {
    uploadPrepared,
    async upload(input: Uint8Array, options: { mime?: string; key?: string } = {}) {
      const document = await prepareR2DocumentUpload(input, options.mime)
      return uploadPrepared(document, options.key ?? 'documents/v1/' + randomUUID() + '.' + document.extension)
    },

    async open(key: string) {
      const mime = mimeForKey(key)
      try {
        const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
          abortSignal: AbortSignal.timeout(TIMEOUT_MS),
        })
        const size = object.ContentLength
        const sha256 = object.Metadata?.sha256
        const stream = object.Body?.transformToWebStream()
        if (!stream || size === undefined || !Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES ||
            object.ContentType !== mime || !sha256 || !/^[0-9a-f]{64}$/.test(sha256)) {
          await stream?.cancel().catch(() => undefined)
          throw new R2DocumentError('integrity')
        }
        return new Response(await verifiedBytes(stream, size, sha256), { headers: { 'Content-Type': mime } })
      } catch (error) {
        if (statusOf(error) === 404 && (error as Error).name !== 'NoSuchBucket') return null
        if (error instanceof R2DocumentError) throw error
        throw new R2DocumentError('unavailable')
      }
    },
  }
}

let storage: ReturnType<typeof createR2DocumentStorage> | undefined

export function getR2DocumentStorage() {
  if (storage) return storage
  const { R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env
  if (!R2_ENDPOINT || !/^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/.test(R2_ENDPOINT) ||
      !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(R2_BUCKET_NAME)) {
    throw new R2DocumentError('unavailable')
  }

  storage = createR2DocumentStorage(new S3Client({
    region: 'auto',
    endpoint: R2_ENDPOINT,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 1,
  }), R2_BUCKET_NAME)
  return storage
}
