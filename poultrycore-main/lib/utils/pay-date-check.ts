/** How a picked payment date sits against today. Both are yyyy-MM-dd. */
export interface PayDateOff {
  when: "past" | "future"
  days: number
  /** "tomorrow", "yesterday", "in 5 days", "5 days ago" */
  label: string
}

/** Null when the date is today, or empty / unreadable (nothing to compare). */
export function payDateOff(payDate: string | null | undefined, today: string): PayDateOff | null {
  const picked = Date.parse(`${(payDate ?? "").slice(0, 10)}T00:00:00Z`)
  const now = Date.parse(`${today}T00:00:00Z`)
  if (Number.isNaN(picked) || Number.isNaN(now) || picked === now) return null
  const diff = Math.round((picked - now) / 86_400_000)
  const days = Math.abs(diff)
  return diff > 0
    ? { when: "future", days, label: days === 1 ? "tomorrow" : `in ${days} days` }
    : { when: "past", days, label: days === 1 ? "yesterday" : `${days} days ago` }
}
