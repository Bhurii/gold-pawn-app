'use client'
import Image from 'next/image'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@/components/ToastProvider'
import ThaiDatePicker from '@/components/ThaiDatePicker'
import { type FundOwnerKey } from '@/lib/fund-owner'
import { pingPushDispatch } from '@/lib/push-client'
import { clearRedemptionSummaryCache } from '@/lib/redemption-cache'
import { uploadSlip } from '@/lib/slip-storage'
import { fmt, getBangkokDateInputValue, toThaiDateShort } from '@/lib/utils'
import { errorMessage, parseNonNegativeMoney, requireDate } from '@/lib/validation'

type PawnRow = {
  id: string
  ticket_no: string
  pawn_date: string
  amount: number
  fund_owner?: FundOwnerKey
}

type InterestPayment = {
  amount: number
}

function RedeemContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { showToast } = useToast()
  const pawnIdFromUrl = searchParams.get('pawn_id')
  const [pawns, setPawns] = useState<PawnRow[]>([])
  const [selected, setSelected] = useState<PawnRow | null>(null)
  const [step, setStep] = useState<'select' | 'upload'>(pawnIdFromUrl ? 'upload' : 'select')
  const [loadingPawn, setLoadingPawn] = useState(Boolean(pawnIdFromUrl))
  const [pawnImage, setPawnImage] = useState<File | null>(null)
  const [pawnPreview, setPawnPreview] = useState('')
  const [transferImage, setTransferImage] = useState<File | null>(null)
  const [transferPreview, setTransferPreview] = useState('')
  const [saving, setSaving] = useState(false)
  const [interestPayments, setInterestPayments] = useState<InterestPayment[]>([])
  const [form, setForm] = useState({
    redeem_date: getBangkokDateInputValue(),
    interest_last: '',
    remark: '',
  })

  const loadInterests = useCallback(async (pawnId: string) => {
    try {
      const response = await fetch(`/api/interest-payments?pawn_id=${encodeURIComponent(pawnId)}`, { cache: 'no-store' })
      const payload = await response.json()
      return response.ok ? (payload?.payments || []) as InterestPayment[] : []
    } catch {
      return []
    }
  }, [])

  const loadPawnById = useCallback(async (pawnId: string) => {
    try {
      const response = await fetch(`/api/pawns/${encodeURIComponent(pawnId)}`, { cache: 'no-store' })
      const payload = await response.json()
      if (response.ok && payload?.pawn) {
        const pawn = payload.pawn as PawnRow
        return { pawn, interests: await loadInterests(pawn.id), step: 'upload' as const }
      }
      return { pawn: null, interests: [], step: 'select' as const }
    } catch {
      return { pawn: null, interests: [], step: 'select' as const }
    }
  }, [loadInterests])

  const loadActivePawns = useCallback(async () => {
    try {
      const response = await fetch('/api/pawns?filter=active&tx_status=active', { cache: 'no-store' })
      const payload = await response.json()
      return response.ok ? (payload?.pawns || []) as PawnRow[] : []
    } catch {
      return []
    }
  }, [])

  useEffect(() => {
    let active = true
    void loadActivePawns().then((nextPawns) => {
      if (active) setPawns(nextPawns)
    })
    if (pawnIdFromUrl) {
      void loadPawnById(pawnIdFromUrl).then((result) => {
        if (!active) return
        setSelected(result.pawn)
        setInterestPayments(result.interests)
        setStep(result.step)
      }).finally(() => { if (active) setLoadingPawn(false) })
    }
    return () => { active = false }
  }, [loadActivePawns, loadPawnById, pawnIdFromUrl])

  async function selectPawn(pawn: PawnRow) {
    setSelected(pawn)
    setInterestPayments(await loadInterests(pawn.id))
    setStep('upload')
  }

  async function handleSave() {
    if (!selected || !form.redeem_date) {
      showToast({ tone: 'error', title: 'ข้อมูลยังไม่ครบ', message: 'กรุณากรอกข้อมูลให้ครบ' })
      return
    }

    setSaving(true)
    try {
      const pawnSlipUrl = pawnImage ? await uploadSlip(pawnImage, 'redeem-pawn') : ''
      const transferSlipUrl = transferImage ? await uploadSlip(transferImage, 'redeem-transfer') : ''
      const redeemDate = requireDate(form.redeem_date, 'Redeem date')
      const interestLast = parseNonNegativeMoney(form.interest_last, 'Last interest')
      const interestPaid = interestPayments.reduce((sum, item) => sum + item.amount, 0)
      const interestTotal = interestPaid + interestLast

      const response = await fetch('/api/pawn-workflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'redeem',
          pawn_id: selected.id,
          ticket_no: selected.ticket_no,
          fund_owner: selected.fund_owner || 'tony',
          redeem_date: redeemDate,
          interest_last: interestLast,
          interest_total: interestTotal,
          total_return: selected.amount + interestTotal,
          pawn_slip_url: pawnSlipUrl,
          transfer_slip_url: transferSlipUrl,
          remark: form.remark.trim(),
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload?.error === 'string' ? payload.error : 'บันทึกรายการไถ่ถอนไม่สำเร็จ')
      }

      clearRedemptionSummaryCache()
      await pingPushDispatch()
      showToast({ tone: 'success', title: 'ส่งคำขอแล้ว', message: 'รอยืนยันการไถ่ถอน' })
      router.push('/')
    } catch (e) {
      showToast({ tone: 'error', title: 'บันทึกไม่สำเร็จ', message: errorMessage(e) })
    } finally {
      setSaving(false)
    }
  }

  const interestPaid = interestPayments.reduce((sum, item) => sum + item.amount, 0)
  const interestLast = Number(form.interest_last) || 0
  const interestTotal = interestPaid + interestLast

  if (loadingPawn) {
    return (
      <main className="page-container">
        <div style={{ padding: '56px 0 20px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button onClick={() => router.push(selected ? `/pawns/${selected.id}` : '/pawns')} style={{ background: 'none', border: 'none', color: 'var(--gold)', fontSize: 26, cursor: 'pointer' }}>←</button>
          <div style={{ fontSize: 22, fontWeight: 800 }}>ไถ่ถอน</div>
        </div>
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40, fontSize: 16 }}>กำลังโหลด...</div>
      </main>
    )
  }

  if (step === 'select') {
    return (
      <main className="page-container">
        <div style={{ padding: '56px 0 20px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button onClick={() => router.push('/pawns')} style={{ background: 'none', border: 'none', color: 'var(--gold)', fontSize: 26, cursor: 'pointer' }}>←</button>
          <div style={{ fontSize: 22, fontWeight: 800 }}>ไถ่ถอน</div>
        </div>
        <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 20 }}>เลือกตั๋วที่จะไถ่ถอน</div>
        {pawns.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40, fontSize: 16 }}>ไม่มีตั๋วที่ใช้งานอยู่</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pawns.map((pawn) => (
              <div key={pawn.id} className="card" onClick={() => void selectPawn(pawn)} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 46, height: 46, borderRadius: 14, background: 'rgba(242,201,76,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>🐣</div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>ตั๋ว #{pawn.ticket_no}</div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{toThaiDateShort(pawn.pawn_date)}</div>
                </div>
                <div style={{ fontWeight: 700, fontSize: 17, color: 'var(--gold)' }}>฿{fmt(pawn.amount)}</div>
              </div>
            ))}
          </div>
        )}
      </main>
    )
  }

  if (!selected) {
    return <main className="page-container"><div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>ไม่พบข้อมูลตั๋ว</div></main>
  }

  return (
    <main className="page-container">
      <div style={{ padding: '56px 0 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <button onClick={() => (pawnIdFromUrl ? router.push(`/pawns/${selected.id}`) : setStep('select'))} style={{ background: 'none', border: 'none', color: 'var(--gold)', fontSize: 26, cursor: 'pointer' }}>←</button>
        <div style={{ fontSize: 20, fontWeight: 800 }}>ไถ่ถอน #{selected.ticket_no}</div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{ flex: 1, height: 4, borderRadius: 99, background: 'var(--gold)' }} />
        <div style={{ flex: 1, height: 4, borderRadius: 99, background: 'var(--border)' }} />
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 4 }}>Step 1/2</div>
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16 }}>
        บันทึกข้อมูล → รอยืนยันรายการ
      </div>

      <div className="panel-gold" style={{ borderRadius: 18, padding: 18, marginBottom: 16 }}>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 4 }}>เงินต้น</div>
        <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--gold)' }}>฿{fmt(selected.amount)}</div>
        {interestPayments.length > 0 && (
          <div style={{ fontSize: 13, color: 'var(--gold-light)', marginTop: 6 }}>
            ตัดดอกแล้ว {interestPayments.length} ครั้ง รวม ฿{fmt(interestPaid)}
          </div>
        )}
      </div>

      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10 }}>1. อัปรูปตั๋วจำนำ (ถ้ามี)</div>
      {pawnPreview ? (
        <div style={{ position: 'relative', marginBottom: 14 }}>
          <Image unoptimized width={1200} height={800} src={pawnPreview} style={{ width: '100%', borderRadius: 14, maxHeight: 180, objectFit: 'contain', background: 'var(--black-800)', display: 'block' }} alt="pawn" />
          <button onClick={() => { setPawnPreview(''); setPawnImage(null) }} style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(0,0,0,0.7)', border: 'none', color: '#fff', borderRadius: 99, width: 30, height: 30, cursor: 'pointer' }}>×</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, border: '1.5px dashed var(--border-hover)', borderRadius: 14, padding: '14px', cursor: 'pointer', background: 'var(--black-800)' }}>
            <input type="file" accept="image/*" capture="environment" onChange={(e) => { const file = e.target.files?.[0]; if (file) { setPawnImage(file); setPawnPreview(URL.createObjectURL(file)) } }} style={{ display: 'none' }} />
            <span style={{ fontSize: 26 }}>📷</span><span style={{ color: 'var(--gold)', fontSize: 13, fontWeight: 600 }}>ถ่ายรูป</span>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, border: '1.5px dashed var(--border-hover)', borderRadius: 14, padding: '14px', cursor: 'pointer', background: 'var(--black-800)' }}>
            <input type="file" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) { setPawnImage(file); setPawnPreview(URL.createObjectURL(file)) } }} style={{ display: 'none' }} />
            <span style={{ fontSize: 26 }}>🖼️</span><span style={{ color: 'var(--gold)', fontSize: 13, fontWeight: 600 }}>เลือกจากคลัง</span>
          </label>
        </div>
      )}

      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10 }}>2. หลักฐานการคืนเงิน (ถ้ามี)</div>
      {transferPreview ? (
        <div style={{ position: 'relative', marginBottom: 14 }}>
          <Image unoptimized width={1200} height={800} src={transferPreview} style={{ width: '100%', borderRadius: 14, maxHeight: 180, objectFit: 'contain', background: 'var(--black-800)', display: 'block' }} alt="transfer" />
          <button onClick={() => { setTransferPreview(''); setTransferImage(null) }} style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(0,0,0,0.7)', border: 'none', color: '#fff', borderRadius: 99, width: 30, height: 30, cursor: 'pointer' }}>×</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, border: '1.5px dashed var(--border-hover)', borderRadius: 14, padding: '14px', cursor: 'pointer', background: 'var(--black-800)' }}>
            <input type="file" accept="image/*" capture="environment" onChange={(e) => { const file = e.target.files?.[0]; if (file) { setTransferImage(file); setTransferPreview(URL.createObjectURL(file)) } }} style={{ display: 'none' }} />
            <span style={{ fontSize: 26 }}>📷</span><span style={{ color: 'var(--gold)', fontSize: 13, fontWeight: 600 }}>ถ่ายรูป</span>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, border: '1.5px dashed var(--border-hover)', borderRadius: 14, padding: '14px', cursor: 'pointer', background: 'var(--black-800)' }}>
            <input type="file" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) { setTransferImage(file); setTransferPreview(URL.createObjectURL(file)) } }} style={{ display: 'none' }} />
            <span style={{ fontSize: 26 }}>🖼️</span><span style={{ color: 'var(--gold)', fontSize: 13, fontWeight: 600 }}>เลือกจากคลัง</span>
          </label>
        </div>
      )}

      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10 }}>3. ดอกเบี้ยงวดสุดท้าย</div>
      <input className="input-field" type="number" placeholder="฿ จำนวนดอก" value={form.interest_last} onChange={(e) => setForm({ ...form, interest_last: e.target.value })} style={{ marginBottom: 12 }} />
      <div style={{ marginBottom: 16 }}>
        <label htmlFor="redemption-remark" style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>หมายเหตุการรับเงินคืน / การนำเงินไปใช้ต่อ (ถ้ามี)</label>
        <textarea
          id="redemption-remark"
          className="input-field"
          value={form.remark}
          maxLength={1000}
          rows={3}
          onChange={(event) => setForm((current) => ({ ...current, remark: event.target.value }))}
          placeholder="เช่น เงินคืน 40,000 บาท นำไปเปิดตั๋วใหม่ #24190 หรือรับเป็นเงินสด"
          style={{ resize: 'vertical', minHeight: 88 }}
        />
        <div style={{ textAlign: 'right', color: 'var(--text-muted)', fontSize: 12, marginTop: 4 }}>{form.remark.length}/1000</div>
      </div>
      <div style={{ marginBottom: 16 }}>
        <ThaiDatePicker
          label="วันที่ไถ่ถอน"
          value={form.redeem_date}
          onChange={(redeem_date) => setForm((current) => ({ ...current, redeem_date }))}
        />
      </div>

      <div className="card" style={{ background: '#0A0A0A', borderRadius: 16, padding: 18, marginBottom: 20 }}>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>สรุปยอด</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
          <span>เงินต้น</span>
          <strong>฿{fmt(selected.amount)}</strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
          <span>ดอกที่ตัดไปแล้ว</span>
          <strong>฿{fmt(interestPaid)}</strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
          <span>ดอกงวดสุดท้าย</span>
          <strong>฿{fmt(interestLast)}</strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--gold)', fontWeight: 800, fontSize: 18 }}>
          <span>รวมดอกทั้งหมด</span>
          <span>฿{fmt(interestTotal)}</span>
        </div>
      </div>

      <button className="btn-primary" onClick={handleSave} disabled={saving} style={{ fontSize: 18 }}>
        {saving ? 'กำลังบันทึก...' : 'ส่งรายการไถ่ถอน'}
      </button>
      <div style={{ height: 32 }} />
    </main>
  )
}

export default function RedeemPage() {
  return (
    <Suspense fallback={<div style={{ color: 'var(--gold)', padding: 40, textAlign: 'center', fontSize: 18 }}>กำลังโหลด...</div>}>
      <RedeemContent />
    </Suspense>
  )
}
