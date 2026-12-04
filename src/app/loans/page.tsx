'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import BottomNav from '@/components/BottomNav'
import { getSession } from '@/lib/auth'
import { toThaiDateShort } from '@/lib/utils'
import {
  canViewAllFunds,
  FUND_OWNER_BADGES,
  FUND_OWNER_BADGE_STYLES,
  FUND_OWNER_LABELS,
  getAccessibleFundOwners,
  isFundOwnerKey,
  type FundOwnerKey,
} from '@/lib/fund-owner'

type LoanRow = {
  id: string
  borrower_name: string
  fund_owner?: FundOwnerKey
  start_date: string
  interest_rate: number
  remaining_principal: number
  status: 'active' | 'closed'
}

type LoanListCache = {
  loans: LoanRow[]
  savedAt: number
}

function getLoanCacheKey(nextFilter: 'all' | 'active' | 'closed', nextScope: string) {
  return `loan-list:${nextScope}:${nextFilter}`
}

function OwnerBadge({ owner }: { owner: FundOwnerKey }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '4px 10px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 700,
        marginTop: 6,
        ...FUND_OWNER_BADGE_STYLES[owner],
      }}
    >
      {FUND_OWNER_BADGES[owner]}
    </span>
  )
}

function getScopeChips(session: ReturnType<typeof getSession>) {
  const owners = getAccessibleFundOwners(session)
  const ownerChips = owners.map((owner) => ({ value: owner, label: FUND_OWNER_LABELS[owner] }))
  return canViewAllFunds(session)
    ? [{ value: 'all' as const, label: 'ทั้งหมด' }, ...ownerChips]
    : ownerChips
}

export default function LoanList() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const session = useMemo(() => getSession(), [])
  const canViewAll = canViewAllFunds(session)
  const defaultScope: 'all' | FundOwnerKey = canViewAllFunds(session) ? 'all' : (session?.user_key || 'tony')
  const [loans, setLoans] = useState<LoanRow[]>([])
  const [loading, setLoading] = useState(true)
  const rawFilter = searchParams.get('filter')
  const filter: 'all' | 'active' | 'closed' = rawFilter === 'active' || rawFilter === 'closed' ? rawFilter : 'all'
  const rawOwnerScope = searchParams.get('owner_scope')
  const ownerScope: 'all' | FundOwnerKey = rawOwnerScope === 'all' && canViewAll
    ? 'all'
    : isFundOwnerKey(rawOwnerScope) ? rawOwnerScope : defaultScope
  const scopeChips = useMemo(() => getScopeChips(session), [session])

  const updateQuery = useCallback((next: { filter?: 'all' | 'active' | 'closed'; ownerScope?: 'all' | FundOwnerKey }) => {
    const params = new URLSearchParams(searchParams.toString())
    const nextFilter = next.filter ?? filter
    const nextOwnerScope = next.ownerScope ?? ownerScope
    if (nextFilter === 'all') params.delete('filter')
    else params.set('filter', nextFilter)
    params.set('owner_scope', nextOwnerScope)
    router.replace(`/loans?${params.toString()}`)
  }, [filter, ownerScope, router, searchParams])

  useEffect(() => {
    loans.slice(0, 3).forEach((loan) => {
      router.prefetch(`/loans/${loan.id}`)
    })
    router.prefetch('/')
  }, [loans, router])

  const loadLoans = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (filter !== 'all') params.set('filter', filter)
      params.set('owner_scope', ownerScope)

      const response = await fetch(`/api/loans?${params.toString()}`, { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload?.error || 'โหลดข้อมูลสินเชื่อไม่สำเร็จ')

      const nextLoans = (payload?.loans || []) as LoanRow[]
      setLoans(nextLoans)
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(getLoanCacheKey(filter, ownerScope), JSON.stringify({ loans: nextLoans, savedAt: Date.now() } satisfies LoanListCache))
      }
    } catch {
      setLoans([])
    } finally {
      setLoading(false)
    }
  }, [filter, ownerScope])

  const readFromCache = useCallback((nextFilter: 'all' | 'active' | 'closed', nextScope: string) => {
    if (typeof window === 'undefined') return null
    try {
      const raw = window.sessionStorage.getItem(getLoanCacheKey(nextFilter, nextScope))
      if (!raw) return null
      return JSON.parse(raw) as LoanListCache
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => readFromCache(filter, ownerScope)).then((cached) => {
      if (!active) return
      if (cached) {
        setLoans(cached.loans || [])
        setLoading(false)
      }
      const cacheFresh = cached && Date.now() - Number(cached.savedAt || 0) < 30_000
      if (!cacheFresh) void loadLoans()
    })
    return () => { active = false }
  }, [filter, loadLoans, ownerScope, readFromCache])

  const fmt = (value: number) => value.toLocaleString('th-TH')

  return (
    <main className="page-container">
      <div style={{ padding: '56px 0 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <Link href="/" style={{ color: 'var(--gold)', fontSize: 26, cursor: 'pointer', textDecoration: 'none' }}>←</Link>
        <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--gold)' }}>สินเชื่อ</div>
        <Link href="/loans/new" style={{ marginLeft: 'auto', background: 'linear-gradient(135deg,#C9922A,#F2C94C)', color: '#080808', borderRadius: 12, padding: '8px 18px', fontSize: 15, fontWeight: 700, cursor: 'pointer', textDecoration: 'none' }}>
          + ใหม่
        </Link>
      </div>

      <div className="card" style={{ marginBottom: 16, padding: 16 }}>
        {scopeChips.length > 1 && (
          <>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10, fontWeight: 700 }}>เจ้าของเงิน</div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
              {scopeChips.map(({ value, label }) => (
                <button key={value} type="button" className="filter-chip" data-active={ownerScope === value} onClick={() => updateQuery({ ownerScope: value })}>
                  {label}
                </button>
              ))}
            </div>
          </>
        )}

        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10, fontWeight: 700 }}>สถานะ</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          {(['all', 'active', 'closed'] as const).map((value) => (
            <button
              key={value}
              onClick={() => updateQuery({ filter: value })}
              className="filter-chip"
              data-active={filter === value}
              type="button"
            >
              {value === 'all' ? 'ทั้งหมด' : value === 'active' ? 'ค้างอยู่' : 'ปิดแล้ว'}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', color: 'var(--gold)', padding: 40, fontSize: 18 }}>กำลังโหลด...</div>
      ) : loans.length === 0 ? (
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40, fontSize: 16 }}>ไม่มีรายการ</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {loans.map((loan) => (
            <Link key={loan.id} href={`/loans/${loan.id}`} className="card" style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 14, textDecoration: 'none', color: 'inherit' }}>
              <div style={{ width: 46, height: 46, borderRadius: 14, background: 'rgba(242,201,76,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>👤</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 17, fontWeight: 700 }}>{loan.borrower_name}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>
                  เริ่ม {toThaiDateShort(loan.start_date)}
                </div>
                <div style={{ marginTop: 4 }}>
                  <OwnerBadge owner={loan.fund_owner || 'tony'} />
                </div>
                {loan.interest_rate > 0 && (
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    ดอก {loan.interest_rate}%/เดือน
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--gold)' }}>฿{fmt(loan.remaining_principal)}</div>
                <span className={loan.status === 'active' ? 'badge-active' : 'badge-closed'}>
                  {loan.status === 'active' ? 'ค้างอยู่' : 'ปิดแล้ว'}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}

      <BottomNav />
    </main>
  )
}
