'use client'
import Image from 'next/image'

import { useCallback, useEffect, useState } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { useToast } from '@/components/ToastProvider'
import { getSession } from '@/lib/auth'
import { type FundOwnerKey } from '@/lib/fund-owner'
import { pingPushDispatch } from '@/lib/push-client'
import { clearRedemptionSummaryCache } from '@/lib/redemption-cache'
import { fmt, toThaiDateLong } from '@/lib/utils'
import { errorMessage } from '@/lib/validation'

type RedemptionRow = {
  id: string
  pawn_id: string
  redeem_date: string
  interest_last: number | null
  interest_total: number | null
  status: string | null
  is_rollover: boolean
  remark: string | null
  pawn_slip_url: string | null
  transfer_slip_url: string | null
}

type PawnRow = {
  id: string
  ticket_no: string
  amount: number
  fund_owner?: FundOwnerKey
}

export default function ConfirmRedeem() {
  const router = useRouter()
  const { id } = useParams()
  const { showToast } = useToast()
  const user = getSession()
  const [redemption, setRedemption] = useState<RedemptionRow | null>(null)
  const [pawn, setPawn] = useState<PawnRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [viewImg, setViewImg] = useState('')

  const loadData = useCallback(async () => {
    const response = await fetch(`/api/redemptions/${encodeURIComponent(String(id))}`, { cache: 'no-store' })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload?.error || 'โหลดข้อมูลตั๋วไม่สำเร็จ')
    return {
      pawn: (payload?.pawn as PawnRow | null) || null,
      redemption: (payload?.redemption as RedemptionRow | null) || null,
    }
  }, [id])

  useEffect(() => {
    if (user?.role === 'viewer') {
      router.replace('/')
      return
    }
    let active = true
    void loadData().then((result) => {
      if (!active) return
      setPawn(result.pawn)
      setRedemption(result.redemption)
    }).catch(() => {
      if (active) {
        setPawn(null)
        setRedemption(null)
      }
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [loadData, router, user?.role])

  async function handleConfirm() {
    if (!redemption || !pawn || redemption.status !== 'pending_confirm' || confirming) return
    setConfirming(true)
    try {
      const response = await fetch('/api/pawn-workflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_redeem',
          redemption_id: redemption.id,
          pawn_id: redemption.pawn_id,
          ticket_no: pawn.ticket_no,
          fund_owner: pawn.fund_owner || 'tony',
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof payload?.error === 'string' ? payload.error : 'ยืนยันไถ่ถอนไม่สำเร็จ')
      }

      clearRedemptionSummaryCache()
      await pingPushDispatch()
      showToast({ tone: 'success', title: 'ยืนยันสำเร็จ', message: 'ไถ่ถอนเรียบร้อยแล้ว' })
      router.replace('/')
    } catch (e) {
      showToast({ tone: 'error', title: 'ยืนยันไม่สำเร็จ', message: errorMessage(e) })
    } finally {
      setConfirming(false)
    }
  }

  if (loading) return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100dvh', color: 'var(--gold)', fontSize: 18 }}>กำลังโหลด...</div>
  if (!redemption || !pawn) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>ไม่พบข้อมูลรายการไถ่ถอน</div>

  const backTarget = `/pawns/${pawn.id}`
  const finalInterest = Number(redemption.interest_last ?? 0)
  const lifetimeInterest = Number(redemption.interest_total ?? finalInterest)
  const receivedThisRedemption = Number(pawn.amount) + finalInterest
  const pending = redemption.status === 'pending_confirm'
  const breakdown = [
    { label: redemption.is_rollover ? 'เงินต้นตั๋วเดิม' : 'เงินต้น', amount: pawn.amount },
    { label: 'ดอกงวดสุดท้าย', amount: finalInterest },
    { label: 'ดอกที่ได้รับก่อนหน้านี้', amount: lifetimeInterest - finalInterest },
    { label: 'ดอกสะสมตลอดตั๋ว', amount: lifetimeInterest },
  ]

  return (
    <main className="page-container">
      {viewImg && (
        <div onClick={() => setViewImg('')} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.97)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <Image unoptimized width={1200} height={800} src={viewImg} style={{ maxWidth: '100%', maxHeight: '90dvh', borderRadius: 12, objectFit: 'contain' }} alt="preview" />
          <button onClick={() => setViewImg('')} style={{ position: 'absolute', top: 20, right: 20, background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', borderRadius: 99, width: 44, height: 44, fontSize: 22, cursor: 'pointer' }}>×</button>
        </div>
      )}

      <div style={{ padding: '56px 0 20px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <button onClick={() => router.push(backTarget)} style={{ background: 'none', border: 'none', color: 'var(--gold)', fontSize: 26, cursor: 'pointer' }}>←</button>
        <div style={{ fontSize: 22, fontWeight: 800 }}>ยืนยันไถ่ถอน</div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{ flex: 1, height: 4, borderRadius: 99, background: 'var(--gold)' }} />
        <div style={{ flex: 1, height: 4, borderRadius: 99, background: 'var(--gold)' }} />
        <div style={{ fontSize: 12, color: 'var(--gold)', marginLeft: 4 }}>Step 2/2</div>
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 20 }}>
        {pending ? 'ตรวจสอบข้อมูลแล้วกดยืนยัน' : redemption.is_rollover ? 'ปิดตั๋วเดิมเพื่อออกตั๋วใหม่' : 'รายการนี้ไม่อยู่ระหว่างรอยืนยัน'}
      </div>

      <div className="panel-gold" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 4 }}>ตั๋ว #{pawn.ticket_no}</div>
        <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 12 }}>วันที่คืน: {toThaiDateLong(redemption.redeem_date)}</div>
        <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px 16px', fontSize: 14, color: 'var(--text-secondary)' }}>
          {breakdown.map(({ label, amount }) => (
            <div key={label} style={{ display: 'contents' }}>
              <dt>{label}</dt>
              <dd style={{ margin: 0, textAlign: 'right', color: 'var(--gold-light)', fontWeight: 700 }}>฿{fmt(amount)}</dd>
            </div>
          ))}
        </dl>
        {!redemption.is_rollover && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)', color: 'var(--gold-light)', fontWeight: 800 }}>
            <span>ยอดรับเงินครั้งนี้</span>
            <strong style={{ fontSize: 24 }}>฿{fmt(receivedThisRedemption)}</strong>
          </div>
        )}
        {redemption.remark ? <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 14, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><strong style={{ color: 'var(--gold-light)' }}>หมายเหตุ:</strong> {redemption.remark}</div> : null}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 14 }}>หลักฐานจากเจ้หลุย</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {redemption.pawn_slip_url ? (
            <div onClick={() => setViewImg(redemption.pawn_slip_url || '')} style={{ cursor: 'pointer' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>ตั๋วจำนำ</div>
              <div style={{ position: 'relative' }}>
                <Image unoptimized width={1200} height={800} src={redemption.pawn_slip_url} style={{ width: '100%', height: 100, borderRadius: 10, objectFit: 'cover', background: 'var(--black-700)' }} alt="pawn" />
                <div style={{ position: 'absolute', inset: 0, borderRadius: 10, background: 'rgba(0,0,0,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>🔍</div>
              </div>
            </div>
          ) : <div style={{ color: 'var(--text-muted)', fontSize: 13, display: 'flex', alignItems: 'center' }}>ไม่มีรูปตั๋ว</div>}
          {redemption.transfer_slip_url ? (
            <div onClick={() => setViewImg(redemption.transfer_slip_url || '')} style={{ cursor: 'pointer' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>สลิปโอนเงิน</div>
              <div style={{ position: 'relative' }}>
                <Image unoptimized width={1200} height={800} src={redemption.transfer_slip_url} style={{ width: '100%', height: 100, borderRadius: 10, objectFit: 'cover', background: 'var(--black-700)' }} alt="transfer" />
                <div style={{ position: 'absolute', inset: 0, borderRadius: 10, background: 'rgba(0,0,0,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>🔍</div>
              </div>
            </div>
          ) : <div style={{ color: 'var(--text-muted)', fontSize: 13, display: 'flex', alignItems: 'center' }}>ไม่มีสลิป</div>}
        </div>
      </div>

      {pending && (
        <button className="btn-primary" onClick={handleConfirm} disabled={confirming} style={{ fontSize: 18, marginBottom: 12 }}>
          {confirming ? 'กำลังยืนยัน...' : 'ยืนยันไถ่ถอนแล้ว'}
        </button>
      )}
      <button onClick={() => router.push(backTarget)} className="btn-secondary" style={{ fontSize: 16 }}>
        {pending ? 'ยังไม่ยืนยัน' : 'กลับหน้าตั๋วจำนำ'}
      </button>
      <div style={{ height: 32 }} />
    </main>
  )
}
