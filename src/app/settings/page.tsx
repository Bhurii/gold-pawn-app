'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import BottomNav from '@/components/BottomNav'
import PushToggleCard from '@/components/PushToggleCard'
import { useToast } from '@/components/ToastProvider'
import { canAccessSettings, clearSession, fetchSession, getSession, isAdmin, type AppUser } from '@/lib/auth'
import { FUND_OWNER_LABELS, type FundOwnerKey } from '@/lib/fund-owner'
import { DEFAULT_OCR_MODEL_ORDER, normalizeOcrModelOrder, OCR_MODEL_OPTIONS, type OcrModelId } from '@/lib/ocr-models'

type SettingsPayload = {
  role: 'owner' | 'agent' | 'viewer'
  userKey: FundOwnerKey
  isAdmin: boolean
  budget: number
  budgets: Record<FundOwnerKey, number>
  hasOwnerPin: boolean
  hasAgentPin: boolean
  hasPhatPin: boolean
  ocrModelOrder: OcrModelId[]
}

type SettingsCache = {
  user: AppUser | null
  settings: SettingsPayload | null
}

const OWNER_ORDER: FundOwnerKey[] = ['tony', 'louise', 'phat']

export default function SettingsPage() {
  const router = useRouter()
  const { showToast } = useToast()
  const [user, setUser] = useState<AppUser | null>(() => getSession())
  const [settings, setSettings] = useState<SettingsPayload | null>(null)
  const [budgetInputs, setBudgetInputs] = useState<Record<FundOwnerKey, string>>({
    tony: '',
    louise: '',
    phat: '',
  })
  const [ownerPin, setOwnerPin] = useState('')
  const [agentPin, setAgentPin] = useState('')
  const [phatPin, setPhatPin] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingBudgetOwner, setSavingBudgetOwner] = useState<FundOwnerKey | ''>('')
  const [savedBudgetOwner, setSavedBudgetOwner] = useState<FundOwnerKey | ''>('')
  const [savingOwnerPin, setSavingOwnerPin] = useState(false)
  const [savingAgentPin, setSavingAgentPin] = useState(false)
  const [savingPhatPin, setSavingPhatPin] = useState(false)
  const [savedOwnerPin, setSavedOwnerPin] = useState(false)
  const [savedAgentPin, setSavedAgentPin] = useState(false)
  const [savedPhatPin, setSavedPhatPin] = useState(false)
  const [ocrModelOrder, setOcrModelOrder] = useState<OcrModelId[]>(DEFAULT_OCR_MODEL_ORDER)
  const [savingOcrModelOrder, setSavingOcrModelOrder] = useState(false)
  const [savedOcrModelOrder, setSavedOcrModelOrder] = useState(false)

  const admin = useMemo(() => isAdmin(user), [user])
  const visibleBudgetOwners = useMemo<FundOwnerKey[]>(() => {
    if (admin) return OWNER_ORDER
    return user ? [user.user_key] : ['tony']
  }, [admin, user])

  const hydrateFromCache = useCallback(() => {
    if (typeof window === 'undefined') return

    try {
      const raw = window.sessionStorage.getItem('settings:app')
      if (!raw) return
      const cached = JSON.parse(raw) as SettingsCache
      setUser(cached.user || getSession())
      setSettings(cached.settings || null)
      setOcrModelOrder(normalizeOcrModelOrder(cached.settings?.ocrModelOrder))
      if (cached.settings?.budgets) {
        setBudgetInputs({
          tony: String(cached.settings.budgets.tony ?? 0),
          louise: String(cached.settings.budgets.louise ?? 0),
          phat: String(cached.settings.budgets.phat ?? 0),
        })
      }
      setLoading(false)
    } catch {
      // Ignore invalid cache and refetch.
    }
  }, [])

  const loadSettings = useCallback(async () => {
    try {
      const response = await fetch('/api/settings/app', { cache: 'no-store' })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload?.error || 'โหลดข้อมูลตั้งค่าไม่สำเร็จ')
      }

      const nextSettings = payload as SettingsPayload
      setSettings(nextSettings)
      setOcrModelOrder(normalizeOcrModelOrder(nextSettings.ocrModelOrder))
      setBudgetInputs({
        tony: String(nextSettings.budgets.tony ?? 0),
        louise: String(nextSettings.budgets.louise ?? 0),
        phat: String(nextSettings.budgets.phat ?? 0),
      })

      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem('settings:app', JSON.stringify({
          user: getSession(),
          settings: nextSettings,
        } satisfies SettingsCache))
      }
    } catch (error) {
      showToast({
        tone: 'error',
        title: 'โหลดข้อมูลไม่สำเร็จ',
        message: error instanceof Error ? error.message : 'ลองเข้าใหม่อีกครั้ง',
      })
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    let active = true

    async function boot() {
      const session = await fetchSession()
      if (!active) return
      if (!canAccessSettings(session)) {
        router.replace('/')
        return
      }
      hydrateFromCache()
      setUser(session)
      await loadSettings()
    }

    void boot()
    return () => { active = false }
  }, [hydrateFromCache, loadSettings, router])

  async function updateSettings(patch: Record<string, unknown>) {
    const response = await fetch('/api/settings/app', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(typeof payload?.error === 'string' ? payload.error : 'บันทึกไม่สำเร็จ')
    }

    await loadSettings()
  }

  async function handleSaveBudget(owner: FundOwnerKey) {
    const parsed = Number(budgetInputs[owner])
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast({
        tone: 'error',
        title: 'วงเงินไม่ถูกต้อง',
        message: 'ใส่วงเงินเป็นตัวเลข 0 หรือมากกว่า',
      })
      return
    }

    setSavingBudgetOwner(owner)
    try {
      await updateSettings({ budget: parsed, budgetOwner: owner })
      setSavedBudgetOwner(owner)
      window.setTimeout(() => setSavedBudgetOwner(''), 2000)
    } catch (error) {
      showToast({
        tone: 'error',
        title: 'บันทึกไม่สำเร็จ',
        message: error instanceof Error ? error.message : 'บันทึกวงเงินไม่สำเร็จ',
      })
    } finally {
      setSavingBudgetOwner('')
    }
  }

  async function handleSaveOwnerPin() {
    if (ownerPin.length !== 6 || !/^\d+$/.test(ownerPin)) {
      showToast({
        tone: 'error',
        title: 'PIN ไม่ถูกต้อง',
        message: 'PIN โทนี่ต้องเป็นตัวเลข 6 หลัก',
      })
      return
    }

    setSavingOwnerPin(true)
    try {
      await updateSettings({ ownerPin })
      setOwnerPin('')
      setSavedOwnerPin(true)
      window.setTimeout(() => setSavedOwnerPin(false), 2000)
    } catch (error) {
      showToast({
        tone: 'error',
        title: 'บันทึกไม่สำเร็จ',
        message: error instanceof Error ? error.message : 'บันทึก PIN โทนี่ไม่สำเร็จ',
      })
    } finally {
      setSavingOwnerPin(false)
    }
  }

  async function handleSaveAgentPin() {
    if (agentPin.length !== 6 || !/^\d+$/.test(agentPin)) {
      showToast({
        tone: 'error',
        title: 'PIN ไม่ถูกต้อง',
        message: 'PIN เจ้หลุยส์ต้องเป็นตัวเลข 6 หลัก',
      })
      return
    }

    setSavingAgentPin(true)
    try {
      await updateSettings({ agentPin })
      setAgentPin('')
      setSavedAgentPin(true)
      window.setTimeout(() => setSavedAgentPin(false), 2000)
    } catch (error) {
      showToast({
        tone: 'error',
        title: 'บันทึกไม่สำเร็จ',
        message: error instanceof Error ? error.message : 'บันทึก PIN เจ้หลุยส์ไม่สำเร็จ',
      })
    } finally {
      setSavingAgentPin(false)
    }
  }

  async function handleSavePhatPin() {
    if (phatPin.length !== 6 || !/^\d+$/.test(phatPin)) {
      showToast({
        tone: 'error',
        title: 'PIN ไม่ถูกต้อง',
        message: 'PIN เจ้ภัสต้องเป็นตัวเลข 6 หลัก',
      })
      return
    }

    setSavingPhatPin(true)
    try {
      await updateSettings({ phatPin })
      setPhatPin('')
      setSavedPhatPin(true)
      window.setTimeout(() => setSavedPhatPin(false), 2000)
    } catch (error) {
      showToast({
        tone: 'error',
        title: 'บันทึกไม่สำเร็จ',
        message: error instanceof Error ? error.message : 'บันทึก PIN เจ้ภัสไม่สำเร็จ',
      })
    } finally {
      setSavingPhatPin(false)
    }
  }

  function moveOcrModel(modelId: OcrModelId, direction: -1 | 1) {
    setSavedOcrModelOrder(false)
    setOcrModelOrder((current) => {
      const index = current.indexOf(modelId)
      const nextIndex = index + direction
      if (index < 0 || nextIndex < 0 || nextIndex >= current.length) return current
      const next = [...current]
      ;[next[index], next[nextIndex]] = [next[nextIndex], next[index]]
      return next
    })
  }

  async function handleSaveOcrModelOrder() {
    setSavingOcrModelOrder(true)
    try {
      await updateSettings({ ocrModelOrder })
      setSavedOcrModelOrder(true)
      showToast({ tone: 'success', title: 'บันทึกลำดับโมเดลแล้ว', message: 'ระบบจะลองโมเดลจากบนลงล่าง' })
    } catch (error) {
      showToast({ tone: 'error', title: 'บันทึกไม่สำเร็จ', message: error instanceof Error ? error.message : 'บันทึกลำดับโมเดลไม่สำเร็จ' })
    } finally {
      setSavingOcrModelOrder(false)
    }
  }

  async function handleLogout() {
    await clearSession()
    window.location.replace('/login')
  }

  if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100dvh',
          color: 'var(--gold)',
          fontSize: 18,
        }}
      >
        กำลังโหลด...
      </div>
    )
  }

  return (
    <main className="page-container">
      <div style={{ padding: '56px 0 24px' }}>
        <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--gold)' }}>ตั้งค่า</div>
        <div style={{ fontSize: 14, color: 'var(--text-muted)', marginTop: 4 }}>
          เข้าระบบเป็น:{' '}
          <span style={{ color: 'var(--gold)', fontWeight: 600 }}>
            {user ? FUND_OWNER_LABELS[user.user_key] : '-'}
          </span>
        </div>
      </div>

      {visibleBudgetOwners.map((owner) => (
        <div key={owner} className="card" style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 16 }}>
            วงเงินลงทุน {admin ? FUND_OWNER_LABELS[owner] : 'ของฉัน'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>จำนวนเงิน (บาท)</div>
          <input
            className="input-field"
            type="number"
            placeholder="เช่น 700000"
            value={budgetInputs[owner]}
            onChange={(event) => setBudgetInputs((current) => ({ ...current, [owner]: event.target.value }))}
            style={{ marginBottom: 16 }}
          />
          <button
            className="btn-primary"
            onClick={() => void handleSaveBudget(owner)}
            disabled={savingBudgetOwner === owner}
            style={{ fontSize: 16 }}
          >
            {savedBudgetOwner === owner
              ? 'บันทึกแล้ว'
              : savingBudgetOwner === owner
                ? 'กำลังบันทึก...'
                : 'บันทึกวงเงิน'}
          </button>
        </div>
      ))}

      {admin && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>PIN โทนี่</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
            {settings?.hasOwnerPin
              ? 'ตั้ง PIN ใหม่ 6 หลักสำหรับแอดมิน'
              : 'ตั้ง PIN 6 หลักสำหรับเข้าแอปในฐานะแอดมิน'}
          </div>
          <input
            className="input-field"
            type="password"
            inputMode="numeric"
            placeholder="ตัวเลข 6 หลัก"
            value={ownerPin}
            onChange={(event) => setOwnerPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
            style={{ marginBottom: 12 }}
          />
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 16 }}>
            {settings?.hasOwnerPin ? 'ตั้งไว้แล้ว ระบบจะไม่แสดง PIN เดิมเพื่อความปลอดภัย' : 'ยังไม่ได้ตั้ง PIN'}
          </div>
          <button className="btn-primary" onClick={() => void handleSaveOwnerPin()} disabled={savingOwnerPin} style={{ fontSize: 16 }}>
            {savedOwnerPin ? 'ตั้ง PIN โทนี่แล้ว' : savingOwnerPin ? 'กำลังบันทึก...' : 'ตั้ง PIN โทนี่'}
          </button>
        </div>
      )}

      {(admin || user?.user_key === 'louise') && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>PIN เจ้หลุยส์</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
            {admin ? 'ตั้งหรือเปลี่ยน PIN ของเจ้หลุยส์' : 'เปลี่ยน PIN ของฉัน'}
          </div>
          <input
            className="input-field"
            type="password"
            inputMode="numeric"
            placeholder="ตัวเลข 6 หลัก"
            value={agentPin}
            onChange={(event) => setAgentPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
            style={{ marginBottom: 12 }}
          />
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 16 }}>
            {settings?.hasAgentPin ? 'ตั้งไว้แล้ว ระบบจะไม่แสดง PIN เดิมเพื่อความปลอดภัย' : 'ยังไม่ได้ตั้ง PIN'}
          </div>
          <button className="btn-primary" onClick={() => void handleSaveAgentPin()} disabled={savingAgentPin} style={{ fontSize: 16 }}>
            {savedAgentPin ? 'บันทึก PIN แล้ว' : savingAgentPin ? 'กำลังบันทึก...' : admin ? 'ตั้ง PIN เจ้หลุยส์' : 'บันทึก PIN ของฉัน'}
          </button>
        </div>
      )}

      {(admin || user?.user_key === 'phat') && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>PIN เจ้ภัส</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
            {admin ? 'ตั้งหรือเปลี่ยน PIN ของเจ้ภัส' : 'เปลี่ยน PIN ของฉัน'}
          </div>
          <input
            className="input-field"
            type="password"
            inputMode="numeric"
            placeholder="ตัวเลข 6 หลัก"
            value={phatPin}
            onChange={(event) => setPhatPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
            style={{ marginBottom: 12 }}
          />
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 16 }}>
            {settings?.hasPhatPin ? 'ตั้งไว้แล้ว ระบบจะไม่แสดง PIN เดิมเพื่อความปลอดภัย' : 'ยังไม่ได้ตั้ง PIN'}
          </div>
          <button className="btn-primary" onClick={() => void handleSavePhatPin()} disabled={savingPhatPin} style={{ fontSize: 16 }}>
            {savedPhatPin ? 'บันทึก PIN แล้ว' : savingPhatPin ? 'กำลังบันทึก...' : admin ? 'ตั้ง PIN เจ้ภัส' : 'บันทึก PIN ของฉัน'}
          </button>
        </div>
      )}

      {admin ? (
        <section className="card" aria-labelledby="ocr-model-order-title" style={{ marginBottom: 16 }}>
          <h2 id="ocr-model-order-title" style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>ลำดับโมเดล AI อ่านรูป</h2>
          <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--text-muted)', marginBottom: 14 }}>
            ระบบจะลองอ่านจากโมเดลบนสุดก่อน แล้วไล่ลงมาตามลำดับเมื่อโมเดลไม่สำเร็จ โมเดลที่ไม่มี API key จะถูกข้าม
          </div>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ocrModelOrder.map((modelId, index) => {
              const model = OCR_MODEL_OPTIONS.find((option) => option.id === modelId)
              if (!model) return null
              return (
                <li key={model.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, border: '1px solid var(--border)', borderRadius: 12 }}>
                  <span style={{ width: 26, height: 26, display: 'grid', placeItems: 'center', borderRadius: 99, background: 'rgba(242,201,76,0.12)', color: 'var(--gold-light)', fontWeight: 800, fontSize: 13 }}>{index + 1}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 14, fontWeight: 700 }}>{model.name}</span>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{model.provider}</span>
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn-secondary" aria-label={`เลื่อน ${model.name} ${model.provider} ขึ้น`} onClick={() => moveOcrModel(model.id, -1)} disabled={index === 0 || savingOcrModelOrder} style={{ padding: '7px 10px', minWidth: 38 }}>↑</button>
                    <button type="button" className="btn-secondary" aria-label={`เลื่อน ${model.name} ${model.provider} ลง`} onClick={() => moveOcrModel(model.id, 1)} disabled={index === ocrModelOrder.length - 1 || savingOcrModelOrder} style={{ padding: '7px 10px', minWidth: 38 }}>↓</button>
                  </div>
                </li>
              )
            })}
          </ol>
          <button type="button" className="btn-primary" onClick={() => void handleSaveOcrModelOrder()} disabled={savingOcrModelOrder} style={{ marginTop: 14, fontSize: 15 }}>
            {savingOcrModelOrder ? 'กำลังบันทึก...' : savedOcrModelOrder ? 'บันทึกลำดับแล้ว' : 'บันทึกลำดับโมเดล'}
          </button>
        </section>
      ) : null}

      <PushToggleCard />

      <button
        onClick={handleLogout}
        className="danger-chip"
        style={{
          width: '100%',
          padding: '16px',
          borderRadius: 16,
          fontSize: 16,
          fontWeight: 700,
          cursor: 'pointer',
          marginBottom: 16,
        }}
      >
        ออกจากระบบ
      </button>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>เกี่ยวกับแอป</div>
        <div style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.8 }}>
          <div>ห่านทองคำ v1.0</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>ระบบดูแลการลงทุนรับจำนำทอง</div>
        </div>
      </div>

      <BottomNav />
      <div style={{ height: 32 }} />
    </main>
  )
}
