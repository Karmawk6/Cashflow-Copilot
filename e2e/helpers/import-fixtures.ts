// Generates the binary spreadsheet fixtures (.xlsx / .xls) at test time from
// SheetJS, so we keep them authoritative and out of git. CSV fixtures live as
// committed text under e2e/fixtures/. Call buildBinaryFixtures() once in a
// beforeAll; it returns absolute paths.

import * as XLSX from 'xlsx'
import * as fs from 'fs'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// SheetJS doesn't auto-wire Node's fs under ESM, so writeFile throws without
// this. Harmless under CommonJS.
XLSX.set_fs(fs)

export interface BinaryFixtures {
  sampleXlsx: string
  sampleXls: string
  multiSheet: string
  serialDates: string
}

// A real Date cell (cellDates) is stored as an Excel serial — this is exactly
// the "Excel serial date" path SheetJS converts back on read.
const d = (y: number, m: number, day: number) => new Date(y, m - 1, day)

function sheet(rows: unknown[][]) {
  return XLSX.utils.aoa_to_sheet(rows, { cellDates: true })
}

let cached: BinaryFixtures | null = null

export function buildBinaryFixtures(): BinaryFixtures {
  if (cached) return cached
  const dir = mkdtempSync(join(tmpdir(), 'duebird-import-'))

  const sampleXlsx = join(dir, 'sample.xlsx')
  const wbXlsx = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wbXlsx,
    sheet([
      ['Company', 'Invoice #', 'Amount', 'Due Date'],
      ['Acme Corp', 'XLSX-001', 3000, d(2025, 8, 1)],
    ]),
    'Invoices'
  )
  XLSX.writeFile(wbXlsx, sampleXlsx)

  const sampleXls = join(dir, 'sample.xls')
  const wbXls = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wbXls,
    sheet([
      ['Company', 'Invoice #', 'Amount', 'Due Date'],
      ['Acme Corp', 'XLS-001', 2100, d(2025, 8, 5)],
    ]),
    'Invoices'
  )
  XLSX.writeFile(wbXls, sampleXls, { bookType: 'xls' })

  const multiSheet = join(dir, 'multi-sheet.xlsx')
  const wbMulti = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wbMulti,
    sheet([
      ['Company', 'Invoice #', 'Amount', 'Due Date'],
      ['Acme Corp', 'MS-001', 1500, d(2025, 1, 20)],
    ]),
    'Invoices'
  )
  XLSX.utils.book_append_sheet(
    wbMulti,
    sheet([['Note'], ['just some notes'], ['and another']]),
    'Notes'
  )
  XLSX.writeFile(wbMulti, multiSheet)

  const serialDates = join(dir, 'excel-serial-dates.xlsx')
  const wbSerial = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wbSerial,
    sheet([
      ['Company', 'Invoice #', 'Amount', 'Due Date'],
      ['Acme Corp', 'SER-001', 1200, d(2025, 9, 15)],
    ]),
    'Invoices'
  )
  XLSX.writeFile(wbSerial, serialDates)

  cached = { sampleXlsx, sampleXls, multiSheet, serialDates }
  return cached
}
