// Field definitions and fuzzy header matching for the importer. Pure &
// isomorphic — used both client-side (to pre-fill the mapping UI) and
// server-side (defensive re-clean at commit).

import type { FieldDef, ImportType } from './types'

const CLIENT_STATUSES = ['active', 'inactive', 'ghosted', 'prospect'] as const
const INVOICE_STATUSES = ['draft', 'sent', 'paid', 'overdue', 'partially_paid', 'cancelled'] as const
const PROPOSAL_STATUSES = ['draft', 'sent', 'viewed', 'follow_up_due', 'won', 'lost'] as const

export const fieldDefs: Record<ImportType, FieldDef[]> = {
  clients: [
    { key: 'company_name', label: 'Company name', required: true, kind: 'text', aliases: ['company_name', 'company', 'business_name', 'business', 'organization', 'organisation', 'client_name', 'client', 'customer', 'customer_name', 'account', 'account_name', 'name'] },
    { key: 'contact_name', label: 'Contact name', kind: 'text', aliases: ['contact_name', 'contact', 'full_name', 'contact_person', 'primary_contact', 'attention'] },
    { key: 'first_name', label: 'First name', kind: 'text', aliases: ['first_name', 'first', 'fname', 'given_name'] },
    { key: 'last_name', label: 'Last name', kind: 'text', aliases: ['last_name', 'last', 'lname', 'surname', 'family_name'] },
    { key: 'email', label: 'Email', kind: 'text', aliases: ['email', 'email_address', 'e_mail', 'contact_email'] },
    { key: 'phone', label: 'Phone', kind: 'text', aliases: ['phone', 'phone_number', 'telephone', 'mobile', 'cell'] },
    { key: 'website', label: 'Website', kind: 'text', aliases: ['website', 'url', 'web', 'site', 'domain'] },
    { key: 'status', label: 'Status', kind: 'status', aliases: ['status', 'stage', 'state'], allowed: CLIENT_STATUSES, default: 'active' },
    { key: 'notes', label: 'Notes', kind: 'text', aliases: ['notes', 'note', 'comments', 'description', 'memo'] },
  ],
  invoices: [
    { key: 'company_name', label: 'Company name', required: true, kind: 'text', aliases: ['company_name', 'company', 'business', 'organization', 'client_name', 'client', 'customer', 'customer_name', 'account', 'account_name', 'bill_to', 'name'] },
    { key: 'invoice_number', label: 'Invoice number', required: true, kind: 'text', aliases: ['invoice_number', 'invoice_no', 'invoice', 'invoice_id', 'number', 'no', 'inv', 'inv_no', 'ref', 'reference'] },
    { key: 'title', label: 'Title / description', kind: 'text', aliases: ['title', 'description', 'memo', 'project', 'item', 'details', 'line_item'] },
    { key: 'amount', label: 'Amount', required: true, kind: 'amount', aliases: ['amount', 'total', 'invoice_total', 'total_amount', 'amount_due', 'grand_total', 'value', 'price', 'balance', 'subtotal', 'sum'] },
    { key: 'amount_paid', label: 'Amount paid', kind: 'amount', aliases: ['amount_paid', 'paid', 'paid_amount', 'payments'] },
    { key: 'issue_date', label: 'Issue date', kind: 'date', aliases: ['issue_date', 'invoice_date', 'date', 'created', 'created_date', 'bill_date'] },
    { key: 'due_date', label: 'Due date', required: true, kind: 'date', aliases: ['due_date', 'due', 'payment_due', 'deadline', 'due_by', 'pay_by', 'expected_date'] },
    { key: 'status', label: 'Status', kind: 'status', aliases: ['status', 'state'], allowed: INVOICE_STATUSES, default: 'sent' },
    { key: 'notes', label: 'Notes', kind: 'text', aliases: ['notes', 'note', 'comments'] },
  ],
  proposals: [
    { key: 'company_name', label: 'Company name', required: true, kind: 'text', aliases: ['company_name', 'company', 'business', 'organization', 'client_name', 'client', 'customer', 'customer_name', 'account', 'name'] },
    { key: 'title', label: 'Title', required: true, kind: 'text', aliases: ['title', 'proposal_title', 'name', 'description', 'project'] },
    { key: 'proposal_number', label: 'Proposal number', kind: 'text', aliases: ['proposal_number', 'proposal_no', 'number', 'ref', 'reference'] },
    { key: 'amount', label: 'Amount', required: true, kind: 'amount', aliases: ['amount', 'total', 'value', 'price', 'quote', 'quoted'] },
    { key: 'sent_date', label: 'Sent date', kind: 'date', aliases: ['sent_date', 'sent', 'date', 'created'] },
    { key: 'expiration_date', label: 'Expiration date', kind: 'date', aliases: ['expiration_date', 'expires', 'valid_until', 'expiry', 'expiration'] },
    { key: 'status', label: 'Status', kind: 'status', aliases: ['status', 'state'], allowed: PROPOSAL_STATUSES, default: 'sent' },
    { key: 'notes', label: 'Notes', kind: 'text', aliases: ['notes', 'note', 'comments'] },
  ],
}

/** Allowed status values + fallback for a given import type (mirrors the DB CHECK). */
export function statusConfig(type: ImportType): { allowed: readonly string[]; fallback: string } {
  const f = fieldDefs[type].find((x) => x.kind === 'status')
  return { allowed: f?.allowed ?? [], fallback: f?.default ?? '' }
}

export const csvTemplates: Record<ImportType, string> = {
  clients: 'company_name,contact_name,email,phone,status,notes\nAcme Corp,Jane Smith,jane@acme.com,555-1234,active,',
  invoices: 'company_name,invoice_number,title,amount,issue_date,due_date,status\nAcme Corp,INV-001,Web work,5000,2025-01-01,2025-01-30,sent',
  proposals: 'company_name,title,proposal_number,amount,sent_date,status\nAcme Corp,Brand Strategy,PROP-001,12000,2025-01-01,sent',
}

/** Collapse a header/alias to a comparable token: lowercase, alphanumerics only. */
export function normalizeKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// Classic Levenshtein edit distance. Only used as a last-resort tie-breaker on
// long tokens, so the small O(n*m) table is fine.
function editDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  let curr = new Array<number>(n + 1)
  for (let i = 1; i <= m; i++) {
    curr[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[n]
}

/**
 * Guess a field→header mapping. Three passes, strongest first, first-field and
 * first-unclaimed-header win:
 *   1. exact normalized-alias match (wins absolutely),
 *   2. substring/token containment (catches "invoice_total"→amount, "deadline"→due),
 *   3. tight edit-distance (only long tokens, distance ≤ 1) as a typo safety net.
 * Passes run across all still-unmapped fields before the next pass begins, so a
 * strong exact match always claims a header before a fuzzy guess can.
 */
export function fuzzyMatchHeaders(headers: string[], type: ImportType): Record<string, string> {
  const fields = fieldDefs[type]
  const norm = headers.map((h) => ({ header: h, key: normalizeKey(h) })).filter((h) => h.key)
  const mapping: Record<string, string> = {}
  const claimed = new Set<string>()

  const claim = (fieldKey: string, header: string) => {
    mapping[fieldKey] = header
    claimed.add(header)
  }
  const available = () => norm.filter((h) => !claimed.has(h.header))

  // Pass 1 — exact alias.
  for (const f of fields) {
    if (mapping[f.key]) continue
    const aliases = new Set(f.aliases.map(normalizeKey))
    const hit = available().find((h) => aliases.has(h.key))
    if (hit) claim(f.key, hit.header)
  }

  // Pass 2 — substring containment (alias ≥ 4 chars to avoid noise).
  for (const f of fields) {
    if (mapping[f.key]) continue
    const aliases = f.aliases.map(normalizeKey).filter((a) => a.length >= 4)
    const hit = available().find((h) =>
      aliases.some((a) => h.key.includes(a) || a.includes(h.key))
    )
    if (hit) claim(f.key, hit.header)
  }

  // Pass 3 — edit distance ≤ 1 on long tokens (typos like "amont"→"amount").
  // Deliberately tight so near-twins in different fields (e.g. "amount" vs the
  // "account" company alias, distance 2) never collide.
  for (const f of fields) {
    if (mapping[f.key]) continue
    const aliases = f.aliases.map(normalizeKey).filter((a) => a.length >= 6)
    const hit = available().find((h) =>
      h.key.length >= 6 && aliases.some((a) => editDistance(a, h.key) <= 1)
    )
    if (hit) claim(f.key, hit.header)
  }

  return mapping
}
