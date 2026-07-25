// QuickBooks Online API client — strictly read-only (queries only, never writes).
// Wrapped behind the QboFetcher interface so tests inject fixtures instead of
// hitting Intuit (the repo never mocks the network — it swaps the dependency).

export interface QboInvoice {
  Id: string
  DocNumber?: string
  TxnDate?: string
  DueDate?: string
  TotalAmt?: number
  Balance?: number
  CustomerRef?: { value: string; name?: string }
  CurrencyRef?: { value?: string; name?: string }
  PrivateNote?: string
}

export interface QboCustomer {
  Id: string
  DisplayName?: string
  CompanyName?: string
  PrimaryEmailAddr?: { Address?: string }
}

export interface QboFetcher {
  fetchInvoices(realmId: string, accessToken: string): Promise<QboInvoice[]>
  fetchCustomers(realmId: string, accessToken: string): Promise<QboCustomer[]>
}

// The QBO query API defaults to 100 rows and caps at 1000, so we page with
// STARTPOSITION/MAXRESULTS until a short page signals the end. Without this,
// a pilot's older invoices would silently never import.
const PAGE_SIZE = 1000
const MINOR_VERSION = '65'

function apiBase(): string {
  return process.env.QUICKBOOKS_ENVIRONMENT === 'production'
    ? 'https://quickbooks.api.intuit.com'
    : 'https://sandbox-quickbooks.api.intuit.com'
}

async function queryAll<T>(realmId: string, accessToken: string, entity: 'Invoice' | 'Customer'): Promise<T[]> {
  const out: T[] = []
  let start = 1
  for (;;) {
    const query = `SELECT * FROM ${entity} STARTPOSITION ${start} MAXRESULTS ${PAGE_SIZE}`
    const url = `${apiBase()}/v3/company/${realmId}/query?query=${encodeURIComponent(query)}&minorversion=${MINOR_VERSION}`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    })
    if (!res.ok) {
      throw new Error(`QBO ${entity} query failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
    }
    const body = await res.json()
    const rows: T[] = body?.QueryResponse?.[entity] ?? []
    out.push(...rows)
    if (rows.length < PAGE_SIZE) break
    start += PAGE_SIZE
  }
  return out
}

export function createQboClient(): QboFetcher {
  return {
    fetchInvoices: (realmId, accessToken) => queryAll<QboInvoice>(realmId, accessToken, 'Invoice'),
    fetchCustomers: (realmId, accessToken) => queryAll<QboCustomer>(realmId, accessToken, 'Customer'),
  }
}
