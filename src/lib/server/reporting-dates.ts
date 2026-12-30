function getMonthRange(year: number, month: number | 'all') {
  if (month === 'all') return { firstDay: `${year}-01-01`, lastDay: `${year}-12-31` }

  const prefix = `${year}-${String(month + 1).padStart(2, '0')}`
  const lastDate = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return { firstDay: `${prefix}-01`, lastDay: `${prefix}-${lastDate}` }
}

export function storedDateFilter(column: string, year: number, month: number | 'all') {
  return [year, year + 543, year + 1086].map((storedYear) => {
    const { firstDay, lastDay } = getMonthRange(storedYear, month)
    return `and(${column}.gte.${firstDay},${column}.lte.${lastDay})`
  }).join(',')
}
