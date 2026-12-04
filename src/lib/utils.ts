const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const THAI_YEAR_THRESHOLD = 2500
const DOUBLE_BUDDHIST_OFFSET_THRESHOLD = 3000

function normalizeStoredYear(year: number) {
  if (year >= DOUBLE_BUDDHIST_OFFSET_THRESHOLD) return year - 1086
  if (year >= THAI_YEAR_THRESHOLD) return year - 543
  return year
}

export function getBangkokDateInputValue(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  return year && month && day ? `${year}-${month}-${day}` : ''
}

function parseDateParts(dateStr: string) {
  if (!dateStr) return null

  const match = DATE_ONLY_PATTERN.exec(dateStr)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const date = new Date(0)
    date.setFullYear(year, month - 1, day)
    date.setHours(0, 0, 0, 0)
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
    return { year, month, day }
  }

  const date = new Date(dateStr)
  if (Number.isNaN(date.getTime())) return null
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() }
}

function toBuddhistYear(year: number) {
  return normalizeStoredYear(year) + 543
}

export function toGregorianDateInput(dateStr: string): string {
  const parts = parseDateParts(dateStr)
  if (!parts) return ''

  const year = normalizeStoredYear(parts.year)
  if (year < 1) return ''
  const normalized = new Date(0)
  normalized.setFullYear(year, parts.month - 1, parts.day)
  if (normalized.getFullYear() !== year || normalized.getMonth() !== parts.month - 1 || normalized.getDate() !== parts.day) return ''
  return `${String(year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

export function toThaiDateShort(dateStr: string): string {
  const parts = parseDateParts(dateStr)
  if (!parts) return ''
  return `${parts.day}/${parts.month}/${toBuddhistYear(parts.year)}`
}

export function toThaiDateLong(dateStr: string): string {
  const parts = parseDateParts(dateStr)
  if (!parts) return ''
  const months = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.']
  return `${parts.day} ${months[parts.month - 1]} ${toBuddhistYear(parts.year)}`
}

export function fmt(n: number): string {
  return n.toLocaleString('th-TH')
}
