import { NextResponse } from 'next/server'
import { getOrganization, getUser } from '@/lib/supabase/server'
import { jsonError } from '@/lib/api/http'
import { parseWorkbook, ImportParseError } from '@/lib/import/parse'
import { MAX_FILE_BYTES } from '@/lib/import/limits'

// SheetJS needs Node APIs (not the Edge runtime); a 10k-row parse can run a few
// seconds, so lift the timeout above the default.
export const runtime = 'nodejs'
export const maxDuration = 60

// Parse an uploaded CSV/XLSX/XLS into a normalized string grid + sheet list.
// Stateless: the client re-uploads with `?sheet=` to switch sheets.
export async function POST(request: Request) {
  const user = await getUser()
  if (!user) return jsonError('Unauthorized', 401)
  const org = await getOrganization()
  if (!org) return jsonError('No organization', 400)

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return jsonError('Expected a file upload', 400)
  }

  const file = form.get('file')
  if (!(file instanceof File)) return jsonError('Missing file', 400)
  if (file.size === 0) return jsonError('That file is empty', 400)
  if (file.size > MAX_FILE_BYTES) {
    return jsonError(`File too large (max ${MAX_FILE_BYTES / 1024 / 1024}MB)`, 413)
  }

  const sheetParam = form.get('sheet')
  const sheet = typeof sheetParam === 'string' && sheetParam ? sheetParam : undefined

  try {
    const buffer = await file.arrayBuffer()
    const grid = parseWorkbook(buffer, file.name, sheet)
    return NextResponse.json(grid)
  } catch (err) {
    if (err instanceof ImportParseError) return jsonError(err.message, 422)
    return jsonError('Could not read that file — make sure it is a valid CSV or Excel file.', 422)
  }
}
