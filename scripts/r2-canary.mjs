
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'

const bucket = 'gold-pawn-documents'
const mime = 'image/png'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const deadline = () => AbortSignal.timeout(12_000)
const status = error => error?.$metadata?.httpStatusCode

async function head(client, Key) {
  try {
    return await client.send(new HeadObjectCommand({ Bucket: bucket, Key }), { abortSignal: deadline() })
  } catch (error) {
    if (status(error) === 404 && error.name !== 'NoSuchBucket') return null
    throw error
  }
}

async function unsignedDenial(response) {
  if (response.status !== 400) {
    await response.body?.cancel()
    return { denied: response.status === 401 || response.status === 403 }
  }
  const reader = response.body?.getReader()
  if (!reader) return { denied: false }
  let xml = ''
  let size = 0
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 4096) return { denied: false }
      xml += decoder.decode(value, { stream: true })
    }
    xml += decoder.decode()
    const code = xml.match(/<Code>([A-Za-z]+)<\/Code>/)?.[1]
    const message = xml.match(/<Message>([^<]+)<\/Message>/)?.[1] ?? ''
    const authMissing = /(?:missing|required|must provide|not present)/i.test(message) &&
      /(?:authorization|authentication|signature)/i.test(message)
    return { denied: Boolean(authMissing && ['InvalidArgument', 'InvalidRequest', 'MissingAuthenticationToken'].includes(code)), code }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export async function runCanary(client, endpoint) {
  const marker = randomUUID()
  const key = 'canary/v1/' + randomUUID() + '.png'
  const report = { status: 'failed', key, upload: false, integrity: false, anonymousStatus: null, removal: 'no-write-attempt' }
  let attempted = false
  try {
    report.stage = 'fixture'
    const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#226c78' } }).png().toBuffer()
    const expectedHash = sha(png)

    report.stage = 'preflight'
    if (await head(client, key)) throw new Error('Key already exists')

    report.stage = 'upload'
    attempted = true
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: png, ContentType: mime, ContentLength: png.length,
      CacheControl: 'private, no-store', IfNoneMatch: '*', Metadata: { sha256: expectedHash, 'canary-id': marker },
    }), { abortSignal: deadline() })
    report.upload = true

    report.stage = 'download'
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: deadline() })
    if (!object.Body || object.ContentLength !== png.length || object.ContentType !== mime ||
        object.Metadata?.sha256 !== expectedHash || object.Metadata?.['canary-id'] !== marker) {
      object.Body?.destroy?.()
      throw new Error('Object metadata differs from fixture')
    }
    const bytes = await object.Body.transformToByteArray()
    if (bytes.length !== png.length || sha(bytes) !== expectedHash) throw new Error('Object bytes differ from fixture')
    report.integrity = true
    report.mime = mime
    report.bytes = bytes.length
    report.sha256 = expectedHash

    report.stage = 'anonymous-read'
    const unsigned = await fetch(endpoint + '/' + bucket + '/' + key, {
      redirect: 'manual', cache: 'no-store', signal: deadline(),
    })
    report.anonymousStatus = unsigned.status
    const denial = await unsignedDenial(unsigned)
    report.anonymousErrorCode = denial.code ?? null
    if (!denial.denied) throw new Error('Anonymous access denial was not established')
    report.stage = 'complete'
  } catch (error) {
    report.httpStatus = status(error) ?? null
    if (report.stage === 'upload' && status(error) === 412) attempted = false
  } finally {
    if (attempted) {
      try {
        const current = await head(client, key)
        if (!current) {
          report.removal = 'absent'
        } else if (current.Metadata?.['canary-id'] !== marker) {
          report.removal = 'ownership-mismatch'
        } else {
          await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: deadline() })
          report.removal = await head(client, key) ? 'still-present' : 'deleted-and-absent'
        }
      } catch {
        report.removal = 'unverified'
      }
    }
  }
  if (report.stage === 'complete' && report.removal === 'deleted-and-absent') report.status = 'passed'
  return report
}

async function main() {
  const endpoint = process.env.R2_ENDPOINT?.replace(/\/$/, '')
  const accessKeyId = process.env.R2_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY
  const destination = process.argv[2]
  if (!endpoint || !/^https:\/\/[0-9a-f]{32}(?:\.(?:eu|fedramp|us))?\.r2\.cloudflarestorage\.com$/.test(endpoint) ||
      !accessKeyId || !secretAccessKey || (process.env.R2_BUCKET_NAME && process.env.R2_BUCKET_NAME !== bucket)) {
    const report = { status: 'blocked', stage: 'credentials-or-target' }
    if (destination) await writeFile(destination, JSON.stringify(report, null, 2), { flag: 'wx' })
    console.log(JSON.stringify(report))
    return 2
  }
  const client = new S3Client({
    region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', maxAttempts: 1,
  })
  try {
    const report = await runCanary(client, endpoint)
    console.log(JSON.stringify(report))
    if (destination) await writeFile(destination, JSON.stringify(report, null, 2), { flag: 'wx' })
    return report.status === 'passed' ? 0 : 1
  } finally {
    client.destroy()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => { process.exitCode = code }).catch(() => {
    console.error('Canary process failed. Check whether it reported a cleanup result.')
    process.exitCode = 1
  })
}
