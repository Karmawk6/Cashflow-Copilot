// SERVER-ONLY. Parses an uploaded CSV/XLSX/XLS file into a normalized string
// grid. Imports SheetJS, so it must never be pulled into a client bundle — do
// not re-export it from a barrel alongside the isomorphic modules; import it
// only from the /api/import/parse route handler.

import * as XLSX from 'xlsx'
import Papa from 'papaparse'
import { MAX_ROWS } from './limits'

export interface ParsedGrid {
  sheets: string[]
  activeSheet: string
  headers: string[]
  rows: Record<string, string>[]
  totalRows: number
}

export class ImportParseError extends Error {}

const pad = (n: number) => String(n).padStart(2, '0')

// Dates are emitted as wall-clock 'YYYY-MM-DD' (local getters) so a cell reading
// "1/30/2025" never drifts to the 29th. Numbers/booleans stringify plainly.
function stringifyCell(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  return String(v)
}

// Ensure every column has a distinct, non-empty header so row objects don't
// collide. Blank headers become "Column N"; repeats get a numeric suffix.
function dedupeHeaders(rawHeaders: unknown[]): string[] {
  const seen = new Map<string, number>()
  return rawHeaders.map((h, i) => {
    let name = stringifyCell(h).trim() || `Column ${i + 1}`
    const count = seen.get(name) ?? 0
    seen.set(name, count + 1)
    if (count > 0) name = `${name} (${count + 1})`
    return name
  })
}

function gridFromRows(headers: string[], dataRows: unknown[][]): Record<string, string>[] {
  return dataRows.map((cells) => {
    const obj: Record<string, string> = {}
    headers.forEach((h, i) => {
      obj[h] = stringifyCell(cells[i])
    })
    return obj
  })
}

function parseExcel(buffer: ArrayBuffer, sheet?: string): ParsedGrid {
  const wb = XLSX.read(new Uint8Array(buffer), {
    type: 'array',
    cellDates: true,
    sheetRows: MAX_ROWS + 1, // header + cap; anything more trips the guard below
  })
  const sheets = wb.SheetNames
  if (sheets.length === 0) throw new ImportParseError('That file has no sheets.')

  const activeSheet = sheet && sheets.includes(sheet) ? sheet : sheets[0]
  const ws = wb.Sheets[activeSheet]
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    blankrows: false,
    defval: '',
  })

  if (aoa.length === 0) throw new ImportParseError('That sheet is empty.')
  const headers = dedupeHeaders(aoa[0])
  const dataRows = aoa.slice(1)
  if (dataRows.length > MAX_ROWS) {
    throw new ImportParseError(`Too many rows (max ${MAX_ROWS.toLocaleString()}).`)
  }
  return {
    sheets,
    activeSheet,
    headers,
    rows: gridFromRows(headers, dataRows),
    totalRows: dataRows.length,
  }
}

function parseCsv(text: string): ParsedGrid {
  const result = Papa.parse<string[]>(text, { skipEmptyLines: true })
  const aoa = result.data.filter((r) => Array.isArray(r))
  if (aoa.length === 0) throw new ImportParseError('That file is empty.')
  const headers = dedupeHeaders(aoa[0])
  const dataRows = aoa.slice(1)
  if (dataRows.length > MAX_ROWS) {
    throw new ImportParseError(`Too many rows (max ${MAX_ROWS.toLocaleString()}).`)
  }
  return {
    sheets: ['Sheet1'],
    activeSheet: 'Sheet1',
    headers,
    rows: gridFromRows(headers, dataRows),
    totalRows: dataRows.length,
  }
}

/**
 * Parse an uploaded file into a string grid. Dispatches on extension; CSV keeps
 * raw string cells (serials/date strings handled later by the cleaning layer),
 * Excel converts date cells to ISO via SheetJS `cellDates`.
 */
export function parseWorkbook(buffer: ArrayBuffer, filename: string, sheet?: string): ParsedGrid {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  if (ext === 'csv' || ext === 'txt' || ext === 'tsv') {
    return parseCsv(new TextDecoder().decode(buffer))
  }
  return parseExcel(buffer, sheet)
}
