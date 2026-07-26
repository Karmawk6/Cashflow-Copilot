// Date value parsing for the importer. Pure & isomorphic.
//
// Handles the four shapes real spreadsheets throw at us: ISO (YYYY-MM-DD),
// slash/dash/dot numeric dates (MM/DD/YYYY or DD/MM/YYYY, disambiguated by the
// data or by the user's chosen order), Excel serial numbers (CSV exports of a
// date-typed cell), and textual month names as a last resort. Everything is
// normalized to a 'YYYY-MM-DD' string with no timezone applied, matching how
// `lib/utils.ts formatDate` renders date-only values.

import type { DateOrder } from './types'

const pad = (n: number) => String(n).padStart(2, '0')

function toIso(year: number, month: number, day: number): string | null {
  if (year < 1000 || year > 9999) return null
  if (month < 1 || month > 12) return null
  if (day < 1 || day > 31) return null
  // Reject impossible calendar days (e.g. 02/30) using a UTC round-trip.
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null
  }
  return `${year}-${pad(month)}-${pad(day)}`
}

function expandYear(y: number): number {
  if (y >= 100) return y
  // 2-digit year: 00–69 → 2000s, 70–99 → 1900s (Excel's own pivot).
  return y <= 69 ? 2000 + y : 1900 + y
}

// Excel serials for real modern invoice dates live in a large range (2000 ≈
// 36526, 2064 ≈ 60000). Gating well above small integers means a bare "5" or a
// stray "2024" in a date column is never mistaken for a serial.
const SERIAL_MIN = 30_000 // ~1982
const SERIAL_MAX = 60_000 // ~2064

function serialToIso(serial: number): string | null {
  // 25569 = days between the Excel epoch (with its 1900 leap-year quirk) and the
  // Unix epoch. Correct for every date after 1900-03-01, which covers our range.
  const ms = Math.round((serial - 25569) * 86_400 * 1000)
  const d = new Date(ms)
  if (isNaN(d.getTime())) return null
  return toIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

interface SlashParts {
  a: number
  b: number
  year: number
}

// Match M/D/Y or D/M/Y with / - or . separators and a 2- or 4-digit year.
const SLASH_RE = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/

function parseSlash(raw: string): SlashParts | null {
  const m = raw.match(SLASH_RE)
  if (!m) return null
  return { a: Number(m[1]), b: Number(m[2]), year: expandYear(Number(m[3])) }
}

/**
 * Parse one cell into 'YYYY-MM-DD', or null if it isn't a recognizable date.
 * `order` only breaks ties for slash dates whose parts are both ≤ 12; a part
 * greater than 12 always wins as the day regardless of the chosen order.
 */
export function parseDateValue(raw: string, order: DateOrder = 'MDY'): string | null {
  const s = (raw ?? '').trim()
  if (!s) return null

  // ISO first — already normalized (e.g. from the xlsx parser's date cells).
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (iso) return toIso(Number(iso[1]), Number(iso[2]), Number(iso[3]))

  // Bare integer in the serial range → Excel serial (CSV path).
  if (/^\d+$/.test(s)) {
    const n = Number(s)
    if (n >= SERIAL_MIN && n <= SERIAL_MAX) return serialToIso(n)
    return null
  }

  const slash = parseSlash(s)
  if (slash) {
    const { a, b, year } = slash
    let month: number
    let day: number
    if (a > 12 && b <= 12) {
      day = a
      month = b
    } else if (b > 12 && a <= 12) {
      month = a
      day = b
    } else {
      // Both ≤ 12 (ambiguous) — honor the chosen order.
      if (order === 'DMY') {
        day = a
        month = b
      } else {
        month = a
        day = b
      }
    }
    return toIso(year, month, day)
  }

  // Textual month names ("Jan 5, 2024", "5 January 2024") — safe to hand to the
  // native parser since there's no D/M ambiguity to get wrong.
  if (/[a-z]/i.test(s)) {
    const d = new Date(s)
    if (!isNaN(d.getTime())) return toIso(d.getFullYear(), d.getMonth() + 1, d.getDate())
  }

  return null
}

/**
 * True when the file contains slash/dash numeric dates whose day-vs-month order
 * cannot be inferred (every such value has both leading parts ≤ 12). ISO,
 * serial, and textual dates never make a file ambiguous.
 */
export function isAmbiguousSlashDate(values: string[]): boolean {
  let sawSlash = false
  for (const v of values) {
    const slash = parseSlash((v ?? '').trim())
    if (!slash) continue
    sawSlash = true
    if (slash.a > 12 || slash.b > 12) return false // a value pins the order
  }
  return sawSlash
}
