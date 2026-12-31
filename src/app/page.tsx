'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FUND_OWNER_BADGES } from '@/lib/fund-owner'
import { getSession, type AppUser } from '@/lib/auth'
import { fmt } from '@/lib/utils'
import BottomNav from '@/components/BottomNav'
import NotificationBell from '@/components/NotificationBell'

type DashboardPayload = {
  budget: number
  activePawns: number
  activeAmount: number
  pendingTopupAmount: number
  activeLoans: number
  loanAmount: number
  monthInterest: number
  pendingPawnsCount: number
  pendingRedeemsCount: number
  user: AppUser
}

type DashboardCache = DashboardPayload & {
  savedAt: number
}

export default function Dashboard() {
  const router = useRouter()
  const [user, setUser] = useState<AppUser | null>(() => getSession())
  const [budget, setBudget] = useState(0)
  const [activePawns, setActivePawns] = useState(0)
  const [activeAmount, setActiveAmount] = useState(0)
  const [pendingTopupAmount, setPendingTopupAmount] = useState(0)
  const [activeLoans, setActiveLoans] = useState(0)
  const [loanAmount, setLoanAmount] = useState(0)
  const [monthInterest, setMonthInterest] = useState(0)
  const [pendingPawnsCount, setPendingPawnsCount] = useState(0)
  const [pendingRedeemsCount, setPendingRedeemsCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const ownerScope = user?.user_key || 'tony'

  const getCacheKey = useCallback((scope: string) => {
    return `dashboard:home:v3:${scope}`
  }, [])

  const readFromCache = useCallback((scope: string) => {
    if (typeof window === 'undefined') return null
    try {
      const raw = window.sessionStorage.getItem(getCacheKey(scope))
      if (!raw) return null
      const cached = JSON.parse(raw) as DashboardCache
      return cached
    } catch {
      return null
    }
  }, [getCacheKey])

  const loadDashboard = useCallback(async (scope: string) => {
    setLoadError('')
    try {
      const response = await fetch(`/api/dashboard?owner_scope=${encodeURIComponent(scope)}`, { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload?.error || 'โหลดข้อมูลหน้าแรกไม่สำเร็จ')
      }

      const data = payload as DashboardPayload
      setBudget(Number(data.budget || 0))
      setActivePawns(Number(data.activePawns || 0))
      setActiveAmount(Number(data.activeAmount || 0))
      setPendingTopupAmount(Number(data.pendingTopupAmount || 0))
      setActiveLoans(Number(data.activeLoans || 0))
      setLoanAmount(Number(data.loanAmount || 0))
      setMonthInterest(Number(data.monthInterest || 0))
      setPendingPawnsCount(Number(data.pendingPawnsCount || 0))
      setPendingRedeemsCount(Number(data.pendingRedeemsCount || 0))
      setUser(data.user || getSession())
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(getCacheKey(scope), JSON.stringify({ ...data, savedAt: Date.now() } satisfies DashboardCache))
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'โหลดข้อมูลหน้าแรกไม่สำเร็จ')
    } finally {
      setLoading(false)
    }
  }, [getCacheKey])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => readFromCache(ownerScope)).then((cached) => {
      if (!active) return
      if (cached) {
        setBudget(Number(cached.budget || 0))
        setActivePawns(Number(cached.activePawns || 0))
        setActiveAmount(Number(cached.activeAmount || 0))
        setPendingTopupAmount(Number(cached.pendingTopupAmount || 0))
        setActiveLoans(Number(cached.activeLoans || 0))
        setLoanAmount(Number(cached.loanAmount || 0))
        setMonthInterest(Number(cached.monthInterest || 0))
        setPendingPawnsCount(Number(cached.pendingPawnsCount || 0))
        setPendingRedeemsCount(Number(cached.pendingRedeemsCount || 0))
        setUser(cached.user || getSession())
        setLoading(false)
      }
      const cacheFresh = cached && Date.now() - Number(cached.savedAt || 0) < 30_000
      if (!cacheFresh) void loadDashboard(ownerScope)
    })
    router.prefetch('/pawns')
    router.prefetch('/loans')
    router.prefetch('/pawn/new')
    return () => { active = false }
  }, [loadDashboard, ownerScope, readFromCache, router])

  const totalInvested = activeAmount + loanAmount
  const remaining = budget - totalInvested
  const usedPct = budget > 0 ? Math.round((totalInvested / budget) * 100) : 0
  const roi = budget > 0 ? ((monthInterest / budget) * 12 * 100).toFixed(1) : '0.0'
  const pendingCount = pendingPawnsCount + pendingRedeemsCount
  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100dvh', color: 'var(--gold)', fontSize: 18 }}>
        Loading...
      </div>
    )
  }

  if (loadError) {
    return (
      <main className="page-container">
        <div role="alert" className="card" style={{ marginTop: 48, color: 'var(--text-primary)' }}>
          <div style={{ marginBottom: 12 }}>โหลดข้อมูลไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง</div>
          <button className="btn-primary" onClick={() => void loadDashboard(ownerScope)}>ลองอีกครั้ง</button>
        </div>
      </main>
    )
  }

  return (
    <main className="page-container">
      <div style={{ padding: '56px 0 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 32 }}>🐣</span>
            <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--gold)' }}>ห่านทองคำ</div>
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>
            สวัสดี {user?.display_name || 'ผู้ใช้'} · {new Date().toLocaleDateString('th-TH-u-ca-buddhist', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' })}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <NotificationBell />
          <Link href="/settings" style={{ cursor: 'pointer', fontSize: 26, textDecoration: 'none' }}>
            ⚙️
          </Link>
        </div>
      </div>

      <div className="panel-gold" style={{ borderRadius: 22, padding: 22, marginBottom: 14 }}>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
          {FUND_OWNER_BADGES[ownerScope]}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
          <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>เงินลงทุนคงเหลือ</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--gold)' }}>฿{fmt(remaining)}</div>
          </div>
          <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>มูลค่ารวม</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--gold-light)' }}>฿{fmt(totalInvested)}</div>
          </div>
        </div>
        <div style={{ background: 'rgba(255,255,255,0.08)', borderRadius: 99, height: 8, marginBottom: 18 }}>
          <div style={{ background: 'linear-gradient(90deg,#C9922A,#F2C94C)', borderRadius: 99, height: 8, width: `${Math.min(usedPct, 100)}%`, transition: 'width 0.5s' }} />
        </div>
        {pendingTopupAmount > 0 && (
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>ยอดเพิ่มทุนรอโอน ฿{fmt(pendingTopupAmount)}</p>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
          {[
            { label: 'ตั๋วใช้งาน', value: `${activePawns} ใบ`, href: `/pawns?filter=active&owner_scope=${ownerScope}` },
            { label: 'เงินกู้คงอยู่', value: `${activeLoans} ราย`, href: `/loans?filter=active&owner_scope=${ownerScope}` },
            { label: 'ผลตอบแทนต่อปี', value: `${roi}%`, href: `/report?owner_scope=${ownerScope}` },
          ].map((item) => (
            <Link
              key={item.label}
              href={item.href}
              style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 14, padding: '12px 8px', textAlign: 'center', cursor: 'pointer', textDecoration: 'none', color: 'inherit' }}
            >
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold)' }}>{item.value}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{item.label}</div>
            </Link>
          ))}
        </div>
      </div>

      <div className="section-label">จำนำทอง</div>
      <div className="card home-action-card" style={{ marginBottom: 14, padding: 16 }}>
        {pendingCount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', marginBottom: 14 }}>
            <span className="badge-pending home-status-pill" data-busy>
              {`${pendingCount} งานค้าง`}
            </span>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
          <Link href="/pawn/new" className="btn-primary" style={{ fontSize: 15, padding: '16px 12px', minHeight: 60, textDecoration: 'none' }}>
            🪺 รับจำนำ
          </Link>
          <Link href="/pawns" className="btn-secondary" style={{ fontSize: 15, padding: '16px 12px', minHeight: 60, background: 'rgba(255,255,255,0.02)', textDecoration: 'none' }}>
            🔍 ค้นหาตั๋ว
          </Link>
        </div>
      </div>

      <div className="section-label">สินเชื่อ</div>
      <div className="card" style={{ marginBottom: 14, padding: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Link href="/loans/new" className="btn-primary" style={{ fontSize: 15, padding: '16px 12px', textDecoration: 'none' }}>
            🌱 ปล่อยกู้ใหม่
          </Link>
          <Link href={`/loans?owner_scope=${ownerScope}`} className="btn-secondary" style={{ fontSize: 15, padding: '16px 12px', textDecoration: 'none' }}>
            🍊 ดูสินเชื่อ
          </Link>
        </div>
      </div>

      <div className="section-label">รายงาน</div>
      <div className="card" style={{ marginBottom: 14, padding: 16 }}>
        <Link href={`/report?owner_scope=${ownerScope}`} className="btn-secondary" style={{ fontSize: 15, padding: '16px 12px', width: '100%', textDecoration: 'none' }}>
          📊 ดูรายงาน
        </Link>
      </div>

      <BottomNav />
    </main>
  )
}
