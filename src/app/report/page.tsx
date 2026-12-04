'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { canViewAllFunds, getOwnerScopeOptions, isFundOwnerKey, type FundOwnerKey } from '@/lib/fund-owner'
import { getSession } from '@/lib/auth'
import { getBangkokDateInputValue, toThaiDateShort, fmt } from '@/lib/utils'
import BottomNav from '@/components/BottomNav'

const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

type PawnDetail = {
  ticket?: string
  amount: number
  date: string
  type: string
}

type LoanDetail = {
  name?: string
  amount: number
  date: string
}

type ReportPayload = {
  budget: number
  activePawnsAmount: number
  activeLoansAmount: number
  newPawnsCount: number
  newPawnsAmount: number
  newPawnDetails: Array<{ ticket: string; amount: number; date: string }>
  monthlyData: number[]
  pawnDetails: PawnDetail[]
  loanDetails: LoanDetail[]
}

type ReportCache = ReportPayload & {
  savedAt: number
}

type SelectedPeriod = number | 'all'
const REPORT_CACHE_VERSION = 'v3'

function getReportCacheKey(year: number, scope: string, period: SelectedPeriod) {
  return `report:${REPORT_CACHE_VERSION}:${scope}:${year}:${period === 'all' ? 'all' : period}`
}

export default function Report() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const session = getSession()
  const defaultScope: FundOwnerKey = session?.user_key || 'tony'
  const bangkokToday = new Date(`${getBangkokDateInputValue()}T00:00:00`)
  const currentYear = bangkokToday.getFullYear()
  const currentMonth = bangkokToday.getMonth()
  const [selectedPeriod, setSelectedPeriod] = useState<SelectedPeriod>(currentMonth)
  const [selectedYear, setSelectedYear] = useState(currentYear)
  const [ownerScope, setOwnerScope] = useState<'all' | FundOwnerKey>(() => {
    const raw = searchParams.get('owner_scope')
    if (raw === 'all') return canViewAllFunds(session) ? 'all' : defaultScope
    return isFundOwnerKey(raw) ? raw : defaultScope
  })
  const [report, setReport] = useState<ReportPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [expandedDetails, setExpandedDetails] = useState({ context: '', pawn: false, loan: false, newPawns: false })
  const reportContext = `${selectedYear}:${ownerScope}:${selectedPeriod}`
  const expandPawn = expandedDetails.context === reportContext && expandedDetails.pawn
  const expandLoan = expandedDetails.context === reportContext && expandedDetails.loan
  const expandNewPawns = expandedDetails.context === reportContext && expandedDetails.newPawns

  const availableYears = useMemo(() => {
    const firstSupportedYear = 2024
    const lastSupportedYear = currentYear + 1
    return Array.from({ length: lastSupportedYear - firstSupportedYear + 1 }, (_, index) => firstSupportedYear + index)
  }, [currentYear])

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('owner_scope', ownerScope)
    const next = `/report?${params.toString()}`
    const current = searchParams.toString() ? `/report?${searchParams.toString()}` : '/report'
    if (next !== current) {
      router.replace(next)
    }
  }, [ownerScope, router, searchParams])

  const loadYearData = useCallback(async (year: number, scope: 'all' | FundOwnerKey, period: SelectedPeriod) => {
    setLoadError('')
    try {
      const monthParam = period === 'all' ? 'all' : String(period)
      const response = await fetch(`/api/report-summary?year=${year}&owner_scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(monthParam)}`, { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload?.error || 'โหลดข้อมูลรายงานไม่สำเร็จ')
      }

      const nextReport = payload as ReportPayload
      setReport(nextReport)
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(getReportCacheKey(year, scope, period), JSON.stringify({ ...nextReport, savedAt: Date.now() } satisfies ReportCache))
      }
    } catch {
      setLoadError('โหลดรายงานไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง')
    } finally {
      setLoading(false)
    }
  }, [])

  const readFromCache = useCallback((year: number, scope: string, period: SelectedPeriod) => {
    if (typeof window === 'undefined') return null
    try {
      const raw = window.sessionStorage.getItem(getReportCacheKey(year, scope, period))
      if (!raw) return null
      return JSON.parse(raw) as ReportCache
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => readFromCache(selectedYear, ownerScope, selectedPeriod)).then((cached) => {
      if (!active) return
      if (cached) {
        setReport(cached)
        setLoading(false)
      }
      const cacheFresh = cached && Date.now() - Number(cached.savedAt || 0) < 60_000
      if (!cacheFresh) void loadYearData(selectedYear, ownerScope, selectedPeriod)
    })
    return () => { active = false }
  }, [loadYearData, ownerScope, readFromCache, selectedPeriod, selectedYear])

  function toggleExpanded(section: 'pawn' | 'loan' | 'newPawns') {
    setExpandedDetails((current) => {
      const state = current.context === reportContext
        ? current
        : { context: reportContext, pawn: false, loan: false, newPawns: false }
      return { ...state, [section]: !state[section] }
    })
  }

  const safeReport = report || {
    budget: 0,
    activePawnsAmount: 0,
    activeLoansAmount: 0,
    newPawnsCount: 0,
    newPawnsAmount: 0,
    newPawnDetails: [],
    monthlyData: Array(12).fill(0),
    pawnDetails: [] as PawnDetail[],
    loanDetails: [] as LoanDetail[],
  }

  const filteredPawnDetails = useMemo(() => safeReport.pawnDetails, [safeReport.pawnDetails])
  const filteredLoanDetails = useMemo(() => safeReport.loanDetails, [safeReport.loanDetails])

  const selectedMonthIndex = typeof selectedPeriod === 'number' ? selectedPeriod : currentMonth
  const pawnInterest = filteredPawnDetails.reduce((sum, detail) => sum + detail.amount, 0)
  const loanInterest = filteredLoanDetails.reduce((sum, detail) => sum + detail.amount, 0)
  const totalInterest = pawnInterest + loanInterest
  const totalInvested = safeReport.activePawnsAmount + safeReport.activeLoansAmount
  const remaining = safeReport.budget - totalInvested
  const roiCurrent = safeReport.budget > 0 ? ((totalInterest / safeReport.budget) * 100).toFixed(2) : '0.00'
  const isYearView = selectedPeriod === 'all'
  const isCurrentYear = selectedYear === currentYear
  const maxBar = Math.max(...safeReport.monthlyData, 1)
  const periodLabel = isYearView ? `ทั้งปี ${selectedYear + 543}` : `${MONTHS_SHORT[selectedMonthIndex]} ${selectedYear + 543}`
  const currentRoiLabel = isYearView ? 'ROI ทั้งปี' : 'ROI เดือนนี้'
  const secondaryRoiLabel = isYearView ? 'เฉลี่ยต่อเดือน' : 'ROI ต่อปี'
  const secondaryRoiValue = isYearView
    ? (safeReport.budget > 0 ? ((totalInterest / safeReport.budget) * 100 / 12).toFixed(2) : '0.00')
    : (safeReport.budget > 0 ? ((totalInterest / safeReport.budget) * 12 * 100).toFixed(1) : '0.0')
  const newPawnsLabel = isYearView ? 'รับจำนำใหม่ทั้งปี' : 'รับจำนำใหม่เดือนนี้'

  return (
    <main className="page-container">
      <div style={{ padding: '56px 0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--gold)' }}>📊 รายงาน</div>
        <select
          value={selectedYear}
          onChange={(e) => setSelectedYear(Number(e.target.value))}
          className="input-field"
          style={{ width: 'auto', padding: '8px 14px', fontSize: 15 }}
        >
          {availableYears.map((year) => (
            <option key={year} value={year}>{year + 543}</option>
          ))}
        </select>
      </div>

      {canViewAllFunds(session) && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {getOwnerScopeOptions(session).map(({ value, label }) => (
            <button key={value} type="button" className="filter-chip" data-active={ownerScope === value} onClick={() => setOwnerScope(value)}>
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-muted)' }}>📈 รายได้รายเดือน พ.ศ. {selectedYear + 543}</div>
          <button
            type="button"
            className="filter-chip"
            data-active={isYearView}
            onClick={() => setSelectedPeriod('all')}
            style={{ minWidth: 68 }}
          >
            ทั้งปี
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 80, marginBottom: 8 }}>
          {safeReport.monthlyData.map((val, index) => (
            <div
              key={index}
              onClick={() => setSelectedPeriod(index)}
              style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, cursor: 'pointer' }}
            >
              <div
                style={{
                  width: '100%',
                  borderRadius: '4px 4px 0 0',
                  height: `${Math.max((val / maxBar) * 70, val > 0 ? 6 : 2)}px`,
                  background: !isYearView && index === selectedPeriod
                    ? 'linear-gradient(180deg,#F2C94C,#C9922A)'
                    : val > 0 ? 'rgba(242,201,76,0.45)' : 'rgba(255,255,255,0.08)',
                  transition: 'height 0.3s',
                }}
              />
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          {MONTHS_SHORT.map((month, index) => (
            <div
              key={index}
              onClick={() => setSelectedPeriod(index)}
              style={{
                flex: 1,
                textAlign: 'center',
                fontSize: 9,
                color: !isYearView && index === selectedPeriod ? 'var(--gold)' : 'var(--text-muted)',
                fontWeight: !isYearView && index === selectedPeriod ? 700 : 400,
                cursor: 'pointer',
              }}
            >
              {month.replace('.', '')}
            </div>
          ))}
        </div>

        <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-secondary)' }}>
          {isYearView ? `ดูยอดรวมทั้งปี ${selectedYear + 543}` : `กำลังดูเดือน ${MONTHS_SHORT[selectedMonthIndex]} ${selectedYear + 543}`}
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', color: 'var(--gold)', padding: 40, fontSize: 18 }}>กำลังโหลด...</div>
      ) : loadError && !report ? (
        <div role="alert" className="card" style={{ marginTop: 12 }}>
          <div style={{ marginBottom: 12 }}>{loadError}</div>
          <button className="btn-primary" onClick={() => void loadYearData(selectedYear, ownerScope, selectedPeriod)}>ลองอีกครั้ง</button>
        </div>
      ) : (
        <>
          {loadError && <div role="alert" className="card" style={{ marginBottom: 12 }}>{loadError}</div>}
          <div className="panel-gold" style={{ padding: 20, marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>📈 รายได้รวม {periodLabel}</div>
            <div style={{ fontSize: 36, fontWeight: 800, color: 'var(--gold)', marginBottom: 4 }}>฿{fmt(totalInterest)}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 14 }}>
              <div style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 12, padding: '10px 12px', textAlign: 'center' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{currentRoiLabel}</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold)' }}>{roiCurrent}%</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 12, padding: '10px 12px', textAlign: 'center' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{secondaryRoiLabel}</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold)' }}>{secondaryRoiValue}%</div>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
              <button
                type="button"
                aria-expanded={expandNewPawns}
                aria-controls="new-pawn-details"
                onClick={() => toggleExpanded('newPawns')}
                style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 12px', textAlign: 'center', color: 'inherit', cursor: 'pointer', font: 'inherit' }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{newPawnsLabel}</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold-light)' }}>{safeReport.newPawnsCount} รายการ</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{expandNewPawns ? 'ซ่อนรายการ' : 'แตะเพื่อดูใบจำนำ'}</div>
              </button>
              <div style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 12, padding: '10px 12px', textAlign: 'center' }}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>ยอดรับจำนำใหม่</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold-light)' }}>฿{fmt(safeReport.newPawnsAmount)}</div>
              </div>
            </div>
          </div>

          <div id="new-pawn-details" className="card" hidden={!expandNewPawns} style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>{newPawnsLabel}</div>
              {safeReport.newPawnDetails.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>ไม่มีรายการรับจำนำใหม่ในช่วงนี้</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {safeReport.newPawnDetails.map((detail) => (
                    <button
                      key={`${detail.ticket}:${detail.date}`}
                      type="button"
                      onClick={() => router.push(`/pawns?search=${encodeURIComponent(detail.ticket)}&owner_scope=${encodeURIComponent(ownerScope)}`)}
                      style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', border: 0, borderBottom: '1px solid var(--border)', background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                    >
                      <span aria-hidden="true" style={{ fontSize: 20 }}>🥚</span>
                      <span style={{ flex: 1 }}>
                        <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>ตั๋ว #{detail.ticket}</span>
                        <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{toThaiDateShort(detail.date)}</span>
                      </span>
                      <span style={{ color: 'var(--gold-light)', fontWeight: 700 }}>฿{fmt(detail.amount)}</span>
                    </button>
                  ))}
                </div>
              )}
          </div>

          <div className="card" style={{ marginBottom: 12 }}>
            <div onClick={() => toggleExpanded('pawn')} style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}>
              <span style={{ fontSize: 28 }}>🥚</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>ดอกจากจำนำทอง</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{filteredPawnDetails.length} รายการ</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--gold)' }}>฿{fmt(pawnInterest)}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', transform: expandPawn ? 'rotate(180deg)' : 'none', display: 'inline-block', transition: 'transform 0.2s' }}>⌄</div>
              </div>
            </div>
            {expandPawn && filteredPawnDetails.length > 0 && (
              <div style={{ marginTop: 14, borderTop: '0.5px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredPawnDetails.map((detail, index) => (
                  <div
                    key={index}
                    onClick={() => router.push(`/pawns?search=${detail.ticket}&owner_scope=${ownerScope}`)}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', padding: '6px 0' }}
                  >
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(242,201,76,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>🥚</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>ตั๋ว #{detail.ticket}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{toThaiDateShort(detail.date)} · {detail.type}</div>
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold-light)' }}>+฿{fmt(detail.amount)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ marginBottom: 12 }}>
            <div onClick={() => toggleExpanded('loan')} style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}>
              <span style={{ fontSize: 28 }}>🍊</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>ดอกจากสินเชื่อ</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{filteredLoanDetails.length} รายการ</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--gold)' }}>฿{fmt(loanInterest)}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', transform: expandLoan ? 'rotate(180deg)' : 'none', display: 'inline-block', transition: 'transform 0.2s' }}>⌄</div>
              </div>
            </div>
            {expandLoan && filteredLoanDetails.length > 0 && (
              <div style={{ marginTop: 14, borderTop: '0.5px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredLoanDetails.map((detail, index) => (
                  <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 0' }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(242,201,76,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0 }}>🍊</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{detail.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{toThaiDateShort(detail.date)}</div>
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold-light)' }}>+฿{fmt(detail.amount)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!isCurrentYear && (
            <div className="info-note">
              ตอนนี้คุณกำลังดูรายได้ของปี {selectedYear + 543} แต่ตัวเลขด้านล่างยังเป็นภาพรวมปัจจุบันของพอร์ต
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
            <div className="card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                {isCurrentYear ? 'เงินลงทุนคงเหลือ' : 'เงินลงทุนคงเหลือปัจจุบัน'}
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold)' }}>฿{fmt(remaining)}</div>
            </div>
            <div className="card" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                {isCurrentYear ? 'มูลค่ารวม' : 'มูลค่ารวมปัจจุบัน'}
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold-light)' }}>฿{fmt(totalInvested)}</div>
            </div>
          </div>
        </>
      )}

      <BottomNav />
      <div style={{ height: 32 }} />
    </main>
  )
}
