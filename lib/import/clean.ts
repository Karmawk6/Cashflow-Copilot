// Value cleaning for the importer. Pure & isomorphic.

/**
 * Parse a messy money string into a number of dollars (the schema stores
 * DECIMAL(12,2) dollars, never cents). Strips currency symbols, spaces, and
 * thousands separators; treats parentheses as negative; and infers the decimal
 * separator so both "$1,234.56" and "€1.234,56" land on 1234.56. Returns null
 * when there's no parseable number.
 */
export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') return isFinite(raw) ? round2(raw) : null

  let s = raw.trim()
  if (!s) return null

  // Accounting-style negatives: (1,234.56) → -1234.56
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  if (s.includes('-')) negative = true

  // Keep only digits and the two possible separators.
  s = s.replace(/[^0-9.,]/g, '')
  if (!s) return null

  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')

  if (lastDot !== -1 && lastComma !== -1) {
    // Both present — the right-most is the decimal separator.
    if (lastDot > lastComma) {
      s = s.replace(/,/g, '') // 1,234.56
    } else {
      s = s.replace(/\./g, '').replace(',', '.') // 1.234,56
    }
  } else if (lastComma !== -1) {
    // Only commas — treat as thousands separators (USD-centric default).
    s = s.replace(/,/g, '')
  }
  // Only dots (or none) — already decimal-ready.

  const n = Number(s)
  if (!isFinite(n)) return null
  return round2(negative ? -n : n)
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Integer cents — the stable key form for duplicate detection. */
export function amountToCents(n: number): number {
  return Math.round(n * 100)
}

/** Canonical company key for matching/dedup: lowercased, whitespace-collapsed. */
export function normalizeCompany(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * The duplicate-detection key for an invoice: client + amount + due date.
 * Used identically for intra-file dedup (client), existing-invoice dedup
 * (server /check), and must stay byte-for-byte consistent across both sides —
 * amount is keyed in integer cents, never as a float.
 */
export function dedupKey(company: string, amount: number, dueDate: string): string {
  return `${normalizeCompany(company)}|${amountToCents(amount)}|${dueDate}`
}

/** A row is blank when every cell is empty after trimming. */
export function isBlankRow(raw: Record<string, string>): boolean {
  return Object.values(raw).every((v) => (v ?? '').trim() === '')
}

/** Normalize a free-text status into the app's snake_case enum form. */
export function normalizeStatus(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '_')
}
