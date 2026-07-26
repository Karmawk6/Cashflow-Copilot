'use client'

import { useCallback, useRef, useState } from 'react'
import { Upload, CheckCircle, AlertCircle, ArrowLeft, Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { toast } from 'sonner'
import { formatCurrency, formatDate } from '@/lib/utils'
import { fieldDefs, csvTemplates, fuzzyMatchHeaders } from '@/lib/import/headers'
import { buildValidation, applyServerChecks } from '@/lib/import/validate'
import { buildRejectedCsv } from '@/lib/import/rejected-csv'
import { MAX_FILE_BYTES, COMMIT_CHUNK } from '@/lib/import/limits'
import type { DateOrder, ImportType, ValidationResult, ValidationRow } from '@/lib/import/types'

interface ParsedGrid {
  sheets: string[]
  activeSheet: string
  headers: string[]
  rows: Record<string, string>[]
  totalRows: number
}

interface CommitResult {
  imported: number
  skipped: number
  failed: number
  errors: string[]
}

const previewColumns: Record<ImportType, { key: string; label: string; kind?: 'amount' | 'date' }[]> = {
  clients: [
    { key: 'company_name', label: 'Company' },
    { key: 'contact_name', label: 'Contact' },
    { key: 'email', label: 'Email' },
    { key: 'status', label: 'Status' },
  ],
  invoices: [
    { key: 'company_name', label: 'Company' },
    { key: 'invoice_number', label: 'Invoice #' },
    { key: 'amount', label: 'Amount', kind: 'amount' },
    { key: 'due_date', label: 'Due', kind: 'date' },
  ],
  proposals: [
    { key: 'company_name', label: 'Company' },
    { key: 'title', label: 'Title' },
    { key: 'amount', label: 'Amount', kind: 'amount' },
    { key: 'sent_date', label: 'Sent', kind: 'date' },
  ],
}

const PREVIEW_LIMIT = 200

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

function statusBadge(row: ValidationRow) {
  if (row.status === 'error') return <Badge variant="destructive">Error</Badge>
  if (row.status === 'warning') {
    return <Badge variant="warning">{row.duplicateOf ? 'Duplicate' : 'Warning'}</Badge>
  }
  return <Badge variant="success">Ready</Badge>
}

function cellValue(row: ValidationRow, col: { key: string; kind?: 'amount' | 'date' }) {
  const v = row.data[col.key]
  if (!v) return <span className="text-muted-foreground">—</span>
  if (col.kind === 'amount') return formatCurrency(Number(v))
  if (col.kind === 'date') return formatDate(v)
  return v
}

export function CsvImport() {
  const [type, setType] = useState<ImportType>('clients')
  const [file, setFile] = useState<File | null>(null)
  const [parsed, setParsed] = useState<ParsedGrid | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [order, setOrder] = useState<DateOrder>('MDY')
  const [dateChosen, setDateChosen] = useState(false)
  const [validation, setValidation] = useState<ValidationResult | null>(null)
  const [includeByRow, setIncludeByRow] = useState<Record<number, boolean>>({})
  const [parsing, setParsing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [result, setResult] = useState<CommitResult | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  // Latest import type, read synchronously by handleFile so a file chosen right
  // after switching type never parses against the previous type's state.
  const typeRef = useRef<ImportType>(type)

  const fields = fieldDefs[type]
  const missingRequired = fields.filter((f) => f.required && !mapping[f.key])

  // Build the preview locally, then (for invoices/proposals) fold in the
  // server's client-existence + duplicate answers. Guarded against races so a
  // slow /check response can't overwrite a newer mapping.
  const revalidate = useCallback(
    async (cfg: { grid: Record<string, string>[]; mapping: Record<string, string>; order: DateOrder; type: ImportType }) => {
      const base = buildValidation(cfg.grid, cfg.mapping, cfg.type, cfg.order)
      setValidation(base)
      if (cfg.type === 'clients' || base.candidates.length === 0) return

      const mySeq = ++seqRef.current
      setChecking(true)
      try {
        const res = await fetch('/api/import/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: cfg.type, candidates: base.candidates }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error)
        if (seqRef.current !== mySeq) return
        setValidation(applyServerChecks(base, cfg.type, data.checks))
      } catch {
        if (seqRef.current === mySeq) toast.error('Could not check for duplicates — you can still import')
      } finally {
        if (seqRef.current === mySeq) setChecking(false)
      }
    },
    []
  )

  const parseFile = useCallback(
    async (theFile: File, theType: ImportType, sheet?: string) => {
      setResult(null)
      setParsing(true)
      try {
        const fd = new FormData()
        fd.append('file', theFile)
        if (sheet) fd.append('sheet', sheet)
        const res = await fetch('/api/import/parse', { method: 'POST', body: fd })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error)
        const grid = data as ParsedGrid
        const guess = fuzzyMatchHeaders(grid.headers, theType)
        setParsed(grid)
        setMapping(guess)
        setIncludeByRow({})
        setDateChosen(false)
        setOrder('MDY')
        await revalidate({ grid: grid.rows, mapping: guess, order: 'MDY', type: theType })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to read that file')
        setParsed(null)
      } finally {
        setParsing(false)
      }
    },
    [revalidate]
  )

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (fileRef.current) fileRef.current.value = ''
    if (!f) return
    if (f.size > MAX_FILE_BYTES) {
      toast.error(`That file is too large (max ${MAX_FILE_BYTES / 1024 / 1024}MB)`)
      return
    }
    setFile(f)
    parseFile(f, typeRef.current)
  }

  const switchSheet = (sheet: string) => {
    if (file) parseFile(file, type, sheet)
  }

  const changeType = (v: ImportType) => {
    typeRef.current = v
    setType(v)
    if (parsed) {
      const guess = fuzzyMatchHeaders(parsed.headers, v)
      setMapping(guess)
      setIncludeByRow({})
      revalidate({ grid: parsed.rows, mapping: guess, order, type: v })
    }
  }

  const updateMapping = (fieldKey: string, header: string) => {
    const next = { ...mapping }
    if (header === '__skip__') delete next[fieldKey]
    else next[fieldKey] = header
    setMapping(next)
    if (parsed) revalidate({ grid: parsed.rows, mapping: next, order, type })
  }

  const chooseOrder = (o: DateOrder) => {
    setOrder(o)
    setDateChosen(true)
    if (parsed) revalidate({ grid: parsed.rows, mapping, order: o, type })
  }

  const toggleInclude = (rowNumber: number) =>
    setIncludeByRow((m) => ({ ...m, [rowNumber]: !m[rowNumber] }))

  const setAllDuplicates = (include: boolean) => {
    if (!validation) return
    setIncludeByRow((m) => {
      const next = { ...m }
      for (const r of validation.rows) if (r.status === 'warning') next[r.rowNumber] = include
      return next
    })
  }

  const isIncluded = (row: ValidationRow) =>
    row.status === 'ok' ? true : row.status === 'warning' ? !!includeByRow[row.rowNumber] : false

  const reset = () => {
    setParsed(null)
    setValidation(null)
    setMapping({})
    setFile(null)
    setIncludeByRow({})
  }

  const downloadTemplate = () => {
    const blob = new Blob([csvTemplates[type]], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `duebird-${type}-template.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const downloadRejected = () => {
    if (!validation || !parsed) return
    const errors = validation.rows.filter((r) => r.status === 'error')
    const csv = buildRejectedCsv(errors, parsed.headers)
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `duebird-${type}-rejected.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const commit = async () => {
    if (!validation) return
    const approved = validation.rows.filter(isIncluded).map((r) => r.data)
    if (approved.length === 0) {
      toast.warning('No rows selected to import')
      return
    }
    setCommitting(true)
    const agg: CommitResult = { imported: 0, skipped: 0, failed: 0, errors: [] }
    try {
      for (const batch of chunk(approved, COMMIT_CHUNK)) {
        const res = await fetch('/api/import/commit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type, rows: batch }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error)
        agg.imported += data.imported
        agg.skipped += data.skipped
        agg.failed += data.failed
        for (const e of data.errors ?? []) {
          if (agg.errors.length < 5 && !agg.errors.includes(e)) agg.errors.push(e)
        }
      }
      setResult(agg)
      reset()
      if (agg.imported > 0) toast.success(`Imported ${agg.imported} ${type}`)
      else toast.warning('Nothing imported — check the messages below')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setCommitting(false)
    }
  }

  const summary = validation?.summary
  const approvedCount = validation ? validation.rows.filter(isIncluded).length : 0
  const errorCount = summary?.error ?? 0
  const showDatePrompt = !!validation?.needsDateDisambiguation && !dateChosen

  // Show flagged rows first so per-row decisions are always reachable.
  const displayRows = validation
    ? [
        ...validation.rows.filter((r) => r.status !== 'ok'),
        ...validation.rows.filter((r) => r.status === 'ok'),
      ].slice(0, PREVIEW_LIMIT)
    : []
  const cols = previewColumns[type]

  return (
    <Card data-testid="csv-import">
      <CardHeader>
        <CardTitle>Import from CSV or Excel</CardTitle>
        <CardDescription>
          Drop a spreadsheet export from any tool — .csv, .xlsx, or .xls. You&apos;ll match its
          columns and review every row before anything is imported.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!parsed && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Import type</Label>
                <Select value={type} onValueChange={(v) => changeType(v as ImportType)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="clients">Clients</SelectItem>
                    <SelectItem value="invoices">Invoices</SelectItem>
                    <SelectItem value="proposals">Proposals</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <Button variant="outline" size="sm" onClick={downloadTemplate} className="w-full">
                  Download template
                </Button>
              </div>
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-muted-foreground/25 p-8 transition-colors hover:border-primary/50">
              {parsing ? (
                <Loader2 className="mb-2 h-8 w-8 animate-spin text-muted-foreground" />
              ) : (
                <Upload className="mb-2 h-8 w-8 text-muted-foreground" />
              )}
              <span className="text-sm font-medium">
                {parsing ? 'Reading your file…' : 'Click to upload a spreadsheet'}
              </span>
              <span className="mt-1 text-xs text-muted-foreground">
                CSV, Excel (.xlsx / .xls) — any column names work, you&apos;ll map them next
              </span>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.xlsx,.xls,text/csv"
                className="sr-only"
                onChange={handleFile}
                disabled={parsing}
              />
            </label>
          </>
        )}

        {parsed && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">
                Review &amp; import{' '}
                <span className="font-normal text-muted-foreground">
                  ({parsed.totalRows} rows in {parsed.activeSheet})
                </span>
              </p>
              <Button variant="ghost" size="sm" onClick={reset} disabled={committing}>
                <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Different file
              </Button>
            </div>

            {parsed.sheets.length > 1 && (
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Sheet</Label>
                <Select value={parsed.activeSheet} onValueChange={switchSheet}>
                  <SelectTrigger className="h-8 w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {parsed.sheets.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Column mapping */}
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Match your columns</p>
              {fields.map((f) => {
                if (f.key === 'first_name' || f.key === 'last_name') {
                  // Only surface the split-name fields if a header actually maps.
                  if (!mapping[f.key] && !parsed.headers.some((h) => h.toLowerCase().includes(f.key.replace('_', '')))) {
                    return null
                  }
                }
                return (
                  <div
                    key={f.key}
                    data-testid={`map-row-${f.key}`}
                    className="grid grid-cols-[1fr_1.4fr] items-center gap-3"
                  >
                    <span className="text-sm">
                      {f.label}
                      {f.required && <span className="text-destructive"> *</span>}
                    </span>
                    <Select
                      value={mapping[f.key] ?? '__skip__'}
                      onValueChange={(v) => updateMapping(f.key, v)}
                    >
                      <SelectTrigger className="h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__skip__">— Skip —</SelectItem>
                        {parsed.headers.map((h) => (
                          <SelectItem key={h} value={h}>
                            {h}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )
              })}
              {missingRequired.length > 0 && (
                <p className="text-sm text-warning-foreground">
                  Map the required field{missingRequired.length > 1 ? 's' : ''}:{' '}
                  {missingRequired.map((f) => f.label).join(', ')}
                </p>
              )}
            </div>

            {/* Date disambiguation */}
            {showDatePrompt && (
              <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
                <p className="text-sm font-medium">Which date format is this file using?</p>
                <p className="text-xs text-muted-foreground">
                  Some dates could be read two ways (e.g. 02/03/2025). Pick the order and we&apos;ll
                  apply it to every date.
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => chooseOrder('MDY')}>
                    Month / Day / Year (US)
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => chooseOrder('DMY')}>
                    Day / Month / Year
                  </Button>
                </div>
              </div>
            )}

            {/* Summary */}
            {summary && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="success">{approvedCount} ready to import</Badge>
                {summary.duplicates > 0 && <Badge variant="warning">{summary.duplicates} duplicate</Badge>}
                {summary.error > 0 && <Badge variant="destructive">{summary.error} error</Badge>}
                {summary.blankSkipped > 0 && (
                  <span className="text-xs text-muted-foreground">{summary.blankSkipped} blank rows skipped</span>
                )}
                {checking && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" /> checking duplicates…
                  </span>
                )}
              </div>
            )}

            {/* Bulk duplicate controls */}
            {summary && summary.duplicates > 0 && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Duplicates:</span>
                <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => setAllDuplicates(true)}>
                  Import all
                </Button>
                <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => setAllDuplicates(false)}>
                  Skip all
                </Button>
              </div>
            )}

            {/* Preview table */}
            {validation && (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">Row</TableHead>
                      <TableHead className="w-24">Status</TableHead>
                      {cols.map((c) => (
                        <TableHead key={c.key}>{c.label}</TableHead>
                      ))}
                      <TableHead>Notes</TableHead>
                      <TableHead className="w-16 text-center">Import</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {displayRows.map((row) => (
                      <TableRow key={row.rowNumber} className={row.status === 'error' ? 'opacity-60' : ''}>
                        <TableCell className="text-xs text-muted-foreground">{row.rowNumber}</TableCell>
                        <TableCell>{statusBadge(row)}</TableCell>
                        {cols.map((c) => (
                          <TableCell key={c.key} className="max-w-[12rem] truncate text-sm">
                            {cellValue(row, c)}
                          </TableCell>
                        ))}
                        <TableCell className="text-xs text-muted-foreground">
                          {row.messages.join('; ')}
                        </TableCell>
                        <TableCell className="text-center">
                          {row.status === 'ok' && <CheckCircle className="mx-auto h-4 w-4 text-success" />}
                          {row.status === 'warning' && (
                            <input
                              type="checkbox"
                              aria-label={`Import row ${row.rowNumber}`}
                              className="h-4 w-4 accent-primary"
                              checked={isIncluded(row)}
                              onChange={() => toggleInclude(row.rowNumber)}
                            />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {validation.rows.length > PREVIEW_LIMIT && (
                  <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                    Showing {PREVIEW_LIMIT} of {validation.rows.length} rows. All selected rows import.
                  </p>
                )}
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={commit}
                disabled={committing || missingRequired.length > 0 || approvedCount === 0}
                className="flex-1"
              >
                {committing ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Importing…
                  </>
                ) : (
                  `Import ${approvedCount} row${approvedCount === 1 ? '' : 's'}`
                )}
              </Button>
              {errorCount > 0 && (
                <Button variant="outline" onClick={downloadRejected} disabled={committing}>
                  <Download className="mr-2 h-4 w-4" /> {errorCount} rejected
                </Button>
              )}
            </div>
          </div>
        )}

        {result && (
          <div className="space-y-2 rounded-lg border p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              {result.failed === 0 && result.imported > 0 ? (
                <CheckCircle className="h-4 w-4 text-success" />
              ) : (
                <AlertCircle className="h-4 w-4 text-warning" />
              )}
              Import complete
            </div>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="rounded bg-success/10 p-2 text-center">
                <div className="font-bold text-success">{result.imported}</div>
                <div className="text-xs text-muted-foreground">Imported</div>
              </div>
              <div className="rounded bg-muted p-2 text-center">
                <div className="font-bold">{result.skipped}</div>
                <div className="text-xs text-muted-foreground">Skipped</div>
              </div>
              <div className="rounded bg-destructive/10 p-2 text-center">
                <div className="font-bold text-destructive">{result.failed}</div>
                <div className="text-xs text-muted-foreground">Failed</div>
              </div>
            </div>
            {result.errors.length > 0 && (
              <ul className="list-disc space-y-1 rounded-md bg-warning/10 p-3 pl-6 text-xs text-muted-foreground">
                {result.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
