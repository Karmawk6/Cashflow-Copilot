import { test, expect, type Page, type Locator } from '@playwright/test'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  admin,
  orgId,
  IS_REMOTE_TARGET,
  createClientRow,
  createInvoiceRow,
} from './helpers/app'
import { buildBinaryFixtures, type BinaryFixtures } from './helpers/import-fixtures'

// Item 10 acceptance: the hardened CSV/Excel importer. Exercises .xlsx/.xls
// parsing, fuzzy header matching, currency + date cleaning (incl. Excel serials
// and the ambiguous-order prompt), duplicate detection with per-row choice,
// blank-row skipping, the multi-sheet picker, and the rejected-rows download.
// Mutates app data + reaches the DB — local demo server only.
test.describe.configure({ mode: 'serial' })

const fixture = (name: string) => join(process.cwd(), 'e2e', 'fixtures', name)

async function startImport(page: Page, type: 'Clients' | 'Invoices' | 'Proposals', file: string) {
  await page.goto('/settings')
  const card = page.getByTestId('csv-import')
  await expect(card).toBeVisible()
  await card.getByRole('combobox').first().click()
  await page.getByRole('option', { name: type, exact: true }).click()
  await card.locator('input[type="file"]').setInputFiles(file)
  await expect(card.getByText('Match your columns')).toBeVisible({ timeout: 20_000 })
  return card
}

const importButton = (card: Locator) => card.getByRole('button', { name: /^Import \d+ row/ })

async function importCount(card: Locator): Promise<number> {
  const label = await importButton(card).textContent()
  return Number(label?.match(/Import (\d+) row/)?.[1] ?? '0')
}

async function commit(card: Locator) {
  await importButton(card).click()
  await expect(card.getByText('Import complete')).toBeVisible({ timeout: 20_000 })
}

async function invoicesByNumber(invoiceNumber: string) {
  const { data } = await admin
    .from('invoices')
    .select('*')
    .eq('organization_id', orgId())
    .eq('invoice_number', invoiceNumber)
  return data ?? []
}

async function clientsByName(companyName: string) {
  const { data } = await admin
    .from('clients')
    .select('*')
    .eq('organization_id', orgId())
    .eq('company_name', companyName)
  return data ?? []
}

async function proposalsByTitle(title: string) {
  const { data } = await admin
    .from('proposals')
    .select('*')
    .eq('organization_id', orgId())
    .eq('title', title)
  return data ?? []
}

test.describe('CSV/Excel import hardening (item 10)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  const createdClientIds: string[] = []
  let bin: BinaryFixtures

  test.beforeAll(async () => {
    bin = buildBinaryFixtures()
    const acme = await createClientRow({ company_name: 'Acme Corp' })
    const globex = await createClientRow({ company_name: 'Globex' })
    const dup = await createClientRow({ company_name: 'Dup Co' })
    createdClientIds.push(acme.id, globex.id, dup.id)
    // Seed an existing invoice the duplicates fixture will collide with.
    await createInvoiceRow(dup.id, {
      invoice_number: 'DUP-EXIST',
      amount: 999,
      due_date: '2025-07-01',
      issue_date: '2025-06-01',
      status: 'sent',
    })
  })

  test.afterAll(async () => {
    // Clients imported by the clients-happy-path test (not seeded by id).
    await admin
      .from('clients')
      .delete()
      .eq('organization_id', orgId())
      .in('company_name', ['Northwind Traders', 'Contoso Ltd'])
    // Client delete cascades invoices + proposals + any queued events.
    for (const id of createdClientIds) {
      await admin.from('clients').delete().eq('id', id)
    }
  })

  test('imports a modern .xlsx file end to end', async ({ page }) => {
    const card = await startImport(page, 'Invoices', bin.sampleXlsx)
    await commit(card)
    const [inv] = await invoicesByNumber('XLSX-001')
    expect(inv?.amount).toBe(3000)
    expect(inv?.due_date).toBe('2025-08-01')
    expect(inv?.client_id).toBe(createdClientIds[0])
  })

  test('imports a legacy .xls file', async ({ page }) => {
    const card = await startImport(page, 'Invoices', bin.sampleXls)
    await commit(card)
    const [inv] = await invoicesByNumber('XLS-001')
    expect(inv?.amount).toBe(2100)
    expect(inv?.due_date).toBe('2025-08-05')
  })

  test('fuzzily maps messy headers (Client / Invoice Total / Due Date)', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('messy-headers.csv'))
    await commit(card)
    const [mh1] = await invoicesByNumber('MH-001')
    expect(mh1?.amount).toBe(2500)
    expect(mh1?.client_id).toBe(createdClientIds[0]) // Acme Corp
    const [mh2] = await invoicesByNumber('MH-002')
    expect(mh2?.amount).toBe(1750)
    expect(mh2?.client_id).toBe(createdClientIds[1]) // Globex
  })

  test('cleans currency strings ($, thousands, parentheses-negative)', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('currency-strings.csv'))
    await commit(card)
    expect((await invoicesByNumber('CUR-001'))[0]?.amount).toBe(1234.56)
    expect((await invoicesByNumber('CUR-002'))[0]?.amount).toBe(1000)
    expect((await invoicesByNumber('CUR-003'))[0]?.amount).toBe(-500)
  })

  test('converts Excel serial dates from an .xlsx', async ({ page }) => {
    const card = await startImport(page, 'Invoices', bin.serialDates)
    await commit(card)
    const [inv] = await invoicesByNumber('SER-001')
    expect(inv?.due_date).toBe('2025-09-15')
  })

  test('asks once for ambiguous date order, then applies it', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('ambiguous-dates.csv'))
    await expect(card.getByText('Which date format is this file using?')).toBeVisible()
    await card.getByRole('button', { name: 'Month / Day / Year (US)' }).click()
    await expect(card.getByText('Which date format is this file using?')).toBeHidden()
    await commit(card)
    expect((await invoicesByNumber('AMB-001'))[0]?.due_date).toBe('2025-02-03')
    expect((await invoicesByNumber('AMB-002'))[0]?.due_date).toBe('2025-04-05')
  })

  test('reads unambiguous mixed dates without asking', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('mixed-dates.csv'))
    await expect(card.getByText('Which date format is this file using?')).toBeHidden()
    await commit(card)
    expect((await invoicesByNumber('MIX-001'))[0]?.due_date).toBe('2025-01-15')
    expect((await invoicesByNumber('MIX-002'))[0]?.due_date).toBe('2025-03-25')
  })

  test('skips fully blank rows', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('blank-rows.csv'))
    await expect(card.getByText('2 blank rows skipped')).toBeVisible()
    expect(await importCount(card)).toBe(2)
    await commit(card)
    expect((await invoicesByNumber('BLK-001')).length).toBe(1)
    expect((await invoicesByNumber('BLK-002')).length).toBe(1)
  })

  test('flags existing + intra-file duplicates and honors per-row choice', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('duplicates.csv'))
    // DUP-001 duplicates the seeded invoice; DUP-003 duplicates DUP-002 in-file.
    await expect(card.getByText('Duplicate', { exact: true })).toHaveCount(2)
    // Default: duplicates skipped, so only the one clean row is selected.
    expect(await importCount(card)).toBe(1)
    // Opt every duplicate back in.
    await card.getByRole('button', { name: 'Import all' }).click()
    expect(await importCount(card)).toBe(3)
    await commit(card)
    expect((await invoicesByNumber('DUP-001')).length).toBe(1)
    expect((await invoicesByNumber('DUP-002')).length).toBe(1)
    expect((await invoicesByNumber('DUP-003')).length).toBe(1)
    expect((await invoicesByNumber('DUP-EXIST')).length).toBe(1) // untouched
  })

  test('offers a sheet picker for multi-sheet workbooks', async ({ page }) => {
    const card = await startImport(page, 'Invoices', bin.multiSheet)
    await expect(card.getByText('rows in Invoices')).toBeVisible()
    // Sheet picker is the first combobox once parsed; switch to the decoy sheet.
    await card.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Notes', exact: true }).click()
    await expect(card.getByText('rows in Notes')).toBeVisible()
  })

  test('downloads rejected rows with reasons and imports only valid ones', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('rejects.csv'))
    expect(await importCount(card)).toBe(1) // REJ-002 (no amount) excluded
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.getByRole('button', { name: /rejected/ }).click(),
    ])
    const content = readFileSync((await download.path())!, 'utf8')
    expect(content).toContain('REJ-002')
    expect(content.toLowerCase()).toContain('amount')
    await commit(card)
    expect((await invoicesByNumber('REJ-001')).length).toBe(1)
    expect((await invoicesByNumber('REJ-002')).length).toBe(0)
  })

  test('imports clients and merges first/last name into contact', async ({ page }) => {
    const card = await startImport(page, 'Clients', fixture('clients.csv'))
    expect(await importCount(card)).toBe(2)
    await commit(card)
    const [northwind] = await clientsByName('Northwind Traders')
    expect(northwind?.contact_name).toBe('Jane Doe')
    expect(northwind?.status).toBe('active')
    const [contoso] = await clientsByName('Contoso Ltd')
    expect(contoso?.status).toBe('prospect')
  })

  test('imports proposals and flags unmatched clients as errors', async ({ page }) => {
    const card = await startImport(page, 'Proposals', fixture('proposals.csv'))
    // Ghost Company isn't a client — server check turns that row into an error.
    await expect(card.getByText('Error', { exact: true })).toHaveCount(1)
    expect(await importCount(card)).toBe(1)
    await commit(card)
    const [proposal] = await proposalsByTitle('Website Redesign')
    expect(proposal?.amount).toBe(12000)
    expect(proposal?.client_id).toBe(createdClientIds[0]) // Acme Corp
    expect((await proposalsByTitle('Orphan Proposal')).length).toBe(0)
  })

  test('supports manual column mapping for unrecognized headers', async ({ page }) => {
    const card = await startImport(page, 'Invoices', fixture('manual-mapping.csv'))
    // "Payer" is not a known company alias, so the required field starts unmapped.
    await expect(card.getByText(/Map the required field.*Company name/)).toBeVisible()
    await card.getByTestId('map-row-company_name').getByRole('combobox').click()
    await page.getByRole('option', { name: 'Payer', exact: true }).click()
    await expect(importButton(card)).toBeEnabled()
    await commit(card)
    const [inv] = await invoicesByNumber('MAN-001')
    expect(inv?.amount).toBe(777)
    expect(inv?.client_id).toBe(createdClientIds[0]) // Acme Corp
  })
})
