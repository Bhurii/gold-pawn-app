export function clearRedemptionSummaryCache() {
  try {
    const storage = window.sessionStorage
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index)
      if (key?.startsWith('dashboard:home:') || key?.startsWith('report:')) storage.removeItem(key)
    }
  } catch {
    // Browser storage access can be disabled.
  }
}
