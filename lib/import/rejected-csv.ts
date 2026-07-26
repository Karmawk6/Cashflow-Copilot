// Build a downloadable CSV of the rows the importer *rejected* (validation
// errors) with a human-readable reason column. Deliberately separate from
// user-skipped duplicates, which are a choice — not a rejection. Pure &
// isomorphic; hand-rolled CSV so the client bundle stays free of a parser dep.

import type { ValidationRow } from './types'

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

/**
 * @param errorRows rows whose status is 'error'
 * @param headers   original source headers, preserved in order
 */
export function buildRejectedCsv(errorRows: ValidationRow[], headers: string[]): string {
  const cols = [...headers, 'error_reason']
  const lines = [cols.map(csvCell).join(',')]
  for (const row of errorRows) {
    const cells = headers.map((h) => csvCell(row.raw[h] ?? ''))
    cells.push(csvCell(row.messages.join('; ')))
    lines.push(cells.join(','))
  }
  return lines.join('\r\n')
}
