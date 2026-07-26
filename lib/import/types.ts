// Shared, isomorphic types for the CSV/Excel importer. No runtime deps.

export type ImportType = 'clients' | 'invoices' | 'proposals'

export type FieldKind = 'text' | 'amount' | 'date' | 'status'

export interface FieldDef {
  key: string
  label: string
  required?: boolean
  kind: FieldKind
  // Header aliases matched (after normalization) against the file's columns.
  aliases: string[]
  // For `kind: 'status'` — the allowed normalized values and the fallback.
  allowed?: readonly string[]
  default?: string
}

export type RowStatus = 'ok' | 'warning' | 'error'

// 'existing' = matches an invoice already in the org; 'file' = matches an
// earlier row in this same upload.
export type DuplicateKind = 'existing' | 'file'

export interface ValidationRow {
  // 1-based row number in the source sheet (header is row 1, first data row 2).
  rowNumber: number
  status: RowStatus
  messages: string[]
  // Cleaned canonical fields keyed by FieldDef.key. All string values; amounts
  // are canonical numeric strings ("1234.56"), dates are 'YYYY-MM-DD'.
  data: Record<string, string>
  // Original row keyed by source header — used to build the rejected-rows CSV.
  raw: Record<string, string>
  duplicateOf?: DuplicateKind
  // Present for invoice/proposal rows that need a server-side client-existence
  // (and, for invoices, duplicate) check. Index correlates the /check response.
  candidate?: DedupCandidate
}

export interface DedupCandidate {
  index: number // index into the ValidationRow[] array
  company: string
  amount: number
  dueDate: string
}

export interface ValidationSummary {
  total: number // non-blank rows considered
  ok: number
  warning: number
  error: number
  duplicates: number
  blankSkipped: number
}

export type DateOrder = 'MDY' | 'DMY'

export interface ValidationResult {
  rows: ValidationRow[]
  summary: ValidationSummary
  // The file has slash/dash dates whose day-vs-month order can't be inferred
  // from the data — the UI asks the user once, then re-validates with a chosen
  // DateOrder.
  needsDateDisambiguation: boolean
  candidates: DedupCandidate[]
}

// One entry per DedupCandidate, aligned by array position, returned by /check.
export interface ServerCheck {
  clientFound: boolean
  duplicate: boolean
}
