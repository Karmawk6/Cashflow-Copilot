// Row validation for the importer preview. Pure & isomorphic (no SheetJS, no DB).
//
// Two phases so the DB round-trip is optional and explicit:
//   1. buildValidation() — clean every row, enforce required fields + value
//      validity, detect INTRA-FILE duplicates, and emit dedup candidates.
//   2. applyServerChecks() — fold in the server's answer for each candidate
//      (client-not-found → error; existing-invoice duplicate → warning).
// The client calls (1), POSTs the candidates to /api/import/check, then calls
// (2) with the response.

import type {
  DateOrder,
  DedupCandidate,
  FieldDef,
  ImportType,
  ServerCheck,
  ValidationResult,
  ValidationRow,
  ValidationSummary,
} from './types'
import { fieldDefs } from './headers'
import { dedupKey, isBlankRow, normalizeStatus, parseAmount } from './clean'
import { parseDateValue, isAmbiguousSlashDate } from './dates'

function summarize(rows: ValidationRow[], blankSkipped: number): ValidationSummary {
  const summary: ValidationSummary = {
    total: rows.length,
    ok: 0,
    warning: 0,
    error: 0,
    duplicates: 0,
    blankSkipped,
  }
  for (const r of rows) {
    summary[r.status]++
    if (r.duplicateOf) summary.duplicates++
  }
  return summary
}

export function buildValidation(
  grid: Record<string, string>[],
  mapping: Record<string, string>,
  type: ImportType,
  order: DateOrder = 'MDY'
): ValidationResult {
  const fields = fieldDefs[type]
  const rows: ValidationRow[] = []
  const candidates: DedupCandidate[] = []
  const seenKeys = new Map<string, number>() // intra-file dedup key → first rowNumber
  let blankSkipped = 0

  const allDateValues: string[] = []
  const dateFields = fields.filter((f) => f.kind === 'date' && mapping[f.key])
  for (const raw of grid) {
    for (const f of dateFields) {
      const v = raw[mapping[f.key]]
      if (v) allDateValues.push(v)
    }
  }
  const needsDateDisambiguation = isAmbiguousSlashDate(allDateValues)

  grid.forEach((raw, i) => {
    if (isBlankRow(raw)) {
      blankSkipped++
      return
    }
    const rowNumber = i + 2 // +1 header, +1 for 1-based
    const messages: string[] = []
    const data: Record<string, string> = {}

    for (const f of fields) {
      const src = mapping[f.key]
      const value = src ? (raw[src] ?? '').trim() : ''
      if (!value) continue

      if (f.kind === 'amount') {
        const n = parseAmount(value)
        if (n == null) {
          messages.push(`Couldn't read ${f.label.toLowerCase()} "${value}"`)
        } else {
          data[f.key] = String(n)
        }
      } else if (f.kind === 'date') {
        const iso = parseDateValue(value, order)
        if (!iso) {
          messages.push(`Couldn't read ${f.label.toLowerCase()} "${value}"`)
        } else {
          data[f.key] = iso
        }
      } else if (f.kind === 'status') {
        const norm = normalizeStatus(value)
        data[f.key] = f.allowed?.includes(norm) ? norm : (f.default ?? norm)
      } else {
        data[f.key] = value
      }
    }

    // Clients: fold first/last name into contact_name when not given directly.
    if (type === 'clients') {
      if (!data.contact_name && (data.first_name || data.last_name)) {
        data.contact_name = [data.first_name, data.last_name].filter(Boolean).join(' ')
      }
      delete data.first_name
      delete data.last_name
    }

    // Required-field errors take precedence over everything else.
    const missing = fields
      .filter((f) => f.required && !data[f.key])
      .map((f) => f.label)
    if (missing.length) {
      messages.unshift(`Missing ${missing.join(', ').toLowerCase()}`)
    }

    let status: ValidationRow['status'] = messages.length ? 'error' : 'ok'
    let duplicateOf: ValidationRow['duplicateOf']

    const rowIndex = rows.length
    let candidate: DedupCandidate | undefined
    if (
      status !== 'error' &&
      (type === 'invoices' || type === 'proposals') &&
      data.company_name
    ) {
      const amount = data.amount ? Number(data.amount) : 0
      candidate = {
        index: rowIndex,
        company: data.company_name,
        amount,
        dueDate: data.due_date ?? '',
      }

      // Intra-file duplicate (invoices only, needs the full key).
      if (type === 'invoices' && data.due_date) {
        const key = dedupKey(data.company_name, amount, data.due_date)
        const firstRow = seenKeys.get(key)
        if (firstRow != null) {
          status = 'warning'
          duplicateOf = 'file'
          messages.push(`Duplicate of row ${firstRow} in this file`)
        } else {
          seenKeys.set(key, rowNumber)
        }
      }
    }

    const row: ValidationRow = { rowNumber, status, messages, data, raw, duplicateOf, candidate }
    rows.push(row)
    if (candidate) candidates.push(candidate)
  })

  return { rows, summary: summarize(rows, blankSkipped), needsDateDisambiguation, candidates }
}

/**
 * Merge the server's per-candidate check into the validated rows. Mutates and
 * returns a fresh result (summary recomputed). `checks` is aligned to
 * `result.candidates` by array position.
 */
export function applyServerChecks(
  result: ValidationResult,
  type: ImportType,
  checks: ServerCheck[]
): ValidationResult {
  result.candidates.forEach((cand, i) => {
    const check = checks[i]
    if (!check) return
    const row = result.rows[cand.index]
    if (!row) return

    if (!check.clientFound) {
      row.status = 'error'
      row.duplicateOf = undefined
      if (!row.messages.some((m) => m.startsWith('No client'))) {
        row.messages.unshift(
          `No client named "${cand.company}" — add it first, or import clients with matching names`
        )
      }
      return
    }

    // Existing-invoice duplicate — a soft warning the user can override.
    if (type === 'invoices' && check.duplicate && row.status !== 'error' && !row.duplicateOf) {
      row.status = 'warning'
      row.duplicateOf = 'existing'
      row.messages.push('Matches an invoice already in Duebird')
    }
  })

  const blankSkipped = result.summary.blankSkipped
  return { ...result, summary: summarize(result.rows, blankSkipped) }
}

export { fieldDefs }
export type { FieldDef }
