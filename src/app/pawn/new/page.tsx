'use client'
import Image from 'next/image'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ToastProvider'
import ThaiDatePicker from '@/components/ThaiDatePicker'
import { getSession } from '@/lib/auth'
import { FUND_OWNER_BADGES, getAccessibleFundOwners, getDefaultFundOwner, type FundOwnerKey } from '@/lib/fund-owner'
import { pingPushDispatch } from '@/lib/push-client'
import { assertImageFile, uploadSlip } from '@/lib/slip-storage'
import { fmt, toGregorianDateInput, toThaiDateShort } from '@/lib/utils'
import { errorMessage, parsePositiveMoney, requireDate } from '@/lib/validation'

type ExistingPawn = {
  id: string
  ticket_no: string
  pawn_date: string
  amount: number
  status: string
  tx_status: string
  fund_owner?: FundOwnerKey
}

export default function NewPawn() {
  const router = useRouter()
  const { showToast } = useToast()
  const session = getSession()
  const availableOwners = getAccessibleFundOwners(session)
  const [fundOwner, setFundOwner] = useState<FundOwnerKey>(getDefaultFundOwner(session))
  const [image, setImage] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [scanning, setScanning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [aiUsed, setAiUsed] = useState('')
  const [ocrError, setOcrError] = useState('')
  const [existingPawn, setExistingPawn] = useState<ExistingPawn | null>(null)
  const [form, setForm] = useState({ ticket_no: '', pawn_date: '', amount: '' })
  const matchedExistingPawn = form.ticket_no.trim().length > 3 ? existingPawn : null

  useEffect(() => {
    router.prefetch('/')
  }, [router])

  function handleImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    try {
      assertImageFile(file)
    } catch (err) {
      showToast({ tone: 'error', title: 'รูปภาพใช้ไม่ได้', message: errorMessage(err) })
      e.currentTarget.value = ''
      return
    }

    setImage(file)
    setPreview(URL.createObjectURL(file))
    setExistingPawn(null)
    void scanImage(file)
  }

  function toBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve((reader.result as string).split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  }

  async function scanImage(file: File) {
    setScanning(true)
    setScanned(false)
    setAiUsed('')
    setOcrError('')
    try {
      const base64 = await toBase64(file)
      const res = await fetch('/api/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, mimeType: file.type }),
      })
      const json = await res.json()
      if (json.success) {
        const ticketNo = json.data.ticket_no?.toString().trim() || ''
        setForm({
          ticket_no: ticketNo,
          pawn_date: toGregorianDateInput(json.data.pawn_date || ''),
          amount: json.data.amount?.toString() || '',
        })
        setScanned(true)
        setAiUsed(json.ai_used || '')
        if (ticketNo) await checkExisting(ticketNo)
      } else {
        setOcrError(json.error || 'AI อ่านไม่ออก กรอกเองได้เลย')
      }
    } catch {
      setOcrError('เชื่อมต่อ AI ไม่ได้ กรอกเองได้เลย')
    } finally {
      setScanning(false)
    }
  }

  async function checkExisting(ticketNo: string) {
    try {
      const response = await fetch(`/api/pawns?search=${encodeURIComponent(ticketNo)}`, { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload?.error || 'โหลดข้อมูลตั๋วไม่สำเร็จ')
      const match = ((payload?.pawns || []) as ExistingPawn[]).find((pawn) => pawn.ticket_no === ticketNo) || null
      setExistingPawn(match)
    } catch {
      setExistingPawn(null)
    }
  }

  useEffect(() => {
    const ticketNo = form.ticket_no.trim()
    if (ticketNo.length <= 3) return

    const timer = window.setTimeout(() => {
      void checkExisting(ticketNo)
    }, 250)

    return () => window.clearTimeout(timer)
  }, [form.ticket_no])

  async function handleSave() {
    if (!form.ticket_no || !form.pawn_date || !form.amount) {
      showToast({ tone: 'error', title: 'ข้อมูลยังไม่ครบ', message: 'กรุณากรอกข้อมูลให้ครบ' })
      return
    }

    setSaving(true)
    try {
      const amount = parsePositiveMoney(form.amount, 'Pawn amount')
      const pawnDate = requireDate(form.pawn_date, 'Pawn date')
      const slipUrl = image ? await uploadSlip(image, 'pawns') : ''

      const response = await fetch('/api/pawn-workflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_pawn',
          ticket_no: form.ticket_no,
          pawn_date: pawnDate,
          amount,
          fund_owner: fundOwner,
          pawn_slip_url: slipUrl,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload?.error === 'string' ? payload.error : 'บันทึกรายการรับจำนำไม่สำเร็จ')
      }

      await pingPushDispatch()
      showToast({ tone: 'success', title: 'บันทึกสำเร็จ', message: 'รอโอนเงินให้รายการนี้' })
      router.push(`/pawns/${payload.pawnId}`)
    } catch (e) {
      showToast({ tone: 'error', title: 'บันทึกไม่สำเร็จ', message: errorMessage(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="page-container">
      <div style={{ padding: '56px 0 20px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <button onClick={() => router.push('/')} style={{ background: 'none', border: 'none', color: 'var(--gold)', fontSize: 26, cursor: 'pointer' }}>←</button>
        <div style={{ fontSize: 22, fontWeight: 800 }}>รับจำนำ</div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20 }}>
        <div style={{ flex: 1, height: 4, borderRadius: 99, background: 'var(--gold)' }} />
        <div style={{ flex: 1, height: 4, borderRadius: 99, background: 'var(--border)' }} />
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 4 }}>Step 1/2</div>
      </div>
      <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 20 }}>
        อัปตั๋ว → AI อ่านข้อมูล → รอโอนเงิน
      </div>

      {availableOwners.length > 1 && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 8, fontWeight: 600 }}>ทุนของใคร</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {availableOwners.map((owner) => (
              <button key={owner} type="button" className="filter-chip" data-active={fundOwner === owner} onClick={() => setFundOwner(owner)}>
                {FUND_OWNER_BADGES[owner]}
              </button>
            ))}
          </div>
        </div>
      )}

      {preview ? (
        <div style={{ marginBottom: 16, position: 'relative' }}>
          <Image unoptimized width={1200} height={800} src={preview} alt="ticket" style={{ width: '100%', borderRadius: 16, maxHeight: 260, objectFit: 'contain', background: 'var(--black-700)' }} />
          <button onClick={() => { setPreview(''); setImage(null); setScanned(false); setExistingPawn(null) }} style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(0,0,0,0.7)', border: 'none', color: '#fff', borderRadius: 99, width: 32, height: 32, cursor: 'pointer', fontSize: 16 }}>×</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, border: '1.5px dashed var(--border-hover)', borderRadius: 16, padding: '20px 12px', cursor: 'pointer', background: 'var(--black-800)' }}>
            <input type="file" accept="image/*" capture="environment" onChange={handleImage} style={{ display: 'none' }} />
            <span style={{ fontSize: 32 }}>📷</span>
            <span style={{ color: 'var(--gold)', fontWeight: 600, fontSize: 15 }}>ถ่ายรูป</span>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, border: '1.5px dashed var(--border-hover)', borderRadius: 16, padding: '20px 12px', cursor: 'pointer', background: 'var(--black-800)' }}>
            <input type="file" accept="image/*" onChange={handleImage} style={{ display: 'none' }} />
            <span style={{ fontSize: 32 }}>🖼️</span>
            <span style={{ color: 'var(--gold)', fontWeight: 600, fontSize: 15 }}>เลือกจากคลัง</span>
          </label>
        </div>
      )}

      {scanning && (
        <div style={{ background: 'rgba(242,201,76,0.1)', border: '0.5px solid var(--border-hover)', borderRadius: 14, padding: '14px 16px', marginBottom: 16 }}>
          <div style={{ color: 'var(--gold)', fontSize: 15 }}>AI กำลังอ่านตั๋ว...</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 4 }}>ใช้ {aiUsed || 'Gemini Flash Lite'}</div>
        </div>
      )}

      {matchedExistingPawn && !scanning && (
        <div style={{ background: 'rgba(242,201,76,0.1)', border: '1px solid rgba(242,201,76,0.4)', borderRadius: 16, padding: 18, marginBottom: 16 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold)', marginBottom: 10 }}>ตั๋วนี้มีในระบบแล้ว</div>
          <div style={{ fontSize: 15, marginBottom: 4 }}>ตั๋ว #{matchedExistingPawn.ticket_no} · ฿{fmt(matchedExistingPawn.amount)}</div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 4 }}>{toThaiDateShort(matchedExistingPawn.pawn_date)}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 16 }}>
            <button onClick={() => router.push(`/pawns/${matchedExistingPawn.id}`)} style={{ padding: '10px 8px', borderRadius: 12, border: '1px solid var(--border-hover)', background: 'transparent', color: 'var(--gold)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              ดูข้อมูล
            </button>
            <button onClick={() => router.push(`/interest?pawn_id=${matchedExistingPawn.id}`)} style={{ padding: '10px 8px', borderRadius: 12, border: '1px solid var(--border-hover)', background: 'transparent', color: 'var(--gold-light)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              ตัดดอก
            </button>
            <button onClick={() => router.push(`/redeem?pawn_id=${matchedExistingPawn.id}`)} style={{ padding: '10px 8px', borderRadius: 12, border: '1px solid var(--border-hover)', background: 'transparent', color: 'var(--danger-soft)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              ไถ่ถอน
            </button>
          </div>
        </div>
      )}

      {scanned && !scanning && !matchedExistingPawn && (
        <div className="soft-success" style={{ borderRadius: 14, padding: '12px 16px', marginBottom: 16 }}>
          <div style={{ color: 'var(--gold-light)', fontSize: 14 }}>AI อ่านตั๋วแล้ว ตรวจสอบข้อมูลด้านล่าง</div>
          {aiUsed && <div style={{ color: 'rgba(249,228,154,0.72)', fontSize: 12, marginTop: 4 }}>ใช้: {aiUsed}</div>}
        </div>
      )}

      {ocrError && !scanning && (
        <div className="danger-chip" style={{ borderRadius: 14, padding: '12px 16px', marginBottom: 16 }}>
          <div style={{ color: 'var(--danger-soft)', fontSize: 14 }}>{ocrError}</div>
        </div>
      )}

      {!matchedExistingPawn && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 8, fontWeight: 600 }}>เลขตั๋ว</div>
              <input className="input-field" placeholder="เช่น 23909" value={form.ticket_no} onChange={(e) => setForm({ ...form, ticket_no: e.target.value })} />
            </div>
            <div>
              <ThaiDatePicker
                label="วันที่จำนำ"
                value={form.pawn_date}
                onChange={(pawn_date) => setForm((current) => ({ ...current, pawn_date }))}
              />
            </div>
            <div>
              <div style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 8, fontWeight: 600 }}>ยอดเงิน</div>
              <input className="input-field" type="number" placeholder="เช่น 45000" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
          </div>

          <button className="btn-primary" onClick={handleSave} disabled={saving} style={{ fontSize: 18, marginTop: 20 }}>
            {saving ? 'กำลังบันทึก...' : 'บันทึกรับจำนำ'}
          </button>
        </>
      )}
      <div style={{ height: 32 }} />
    </main>
  )
}
