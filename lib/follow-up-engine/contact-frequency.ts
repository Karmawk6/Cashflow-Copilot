// Contact-frequency guardrail (item 6): don't email the same client twice
// within the workspace's minimum window. The math lives here so the queue badge
// and the authoritative send-time check can never drift.

export interface HeldInfo {
  held: boolean
  daysSince: number
}

/**
 * Whether a client is currently inside the "too soon to email again" window.
 * Returns null when the guardrail doesn't apply — disabled (minDays <= 0) or no
 * prior contact on record.
 */
export function heldDaysInfo(
  lastContactDate: string | null | undefined,
  minDays: number | null | undefined,
  now = new Date()
): HeldInfo | null {
  if (!minDays || minDays <= 0) return null
  if (!lastContactDate) return null
  const daysSince = Math.floor((now.getTime() - new Date(lastContactDate).getTime()) / (1000 * 60 * 60 * 24))
  return { held: daysSince < minDays, daysSince }
}
