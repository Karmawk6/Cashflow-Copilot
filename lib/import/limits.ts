// Shared import limits. Pure constants — safe to import from both client and
// server. Deliberately imports nothing so it never drags a server-only module
// (e.g. the SheetJS parser) into a client bundle.

// Upload cap. Kept under Vercel's 4.5MB serverless request-body limit so the
// multipart POST to /api/import/parse never gets rejected at the platform edge.
export const MAX_FILE_BYTES = 4 * 1024 * 1024

// Row cap. A 4MB xlsx is zip-compressed and can expand to millions of cells, so
// the parser also bounds itself (SheetJS `sheetRows`) — this is the ceiling we
// advertise and enforce.
export const MAX_ROWS = 10_000

// How many cleaned rows the client sends per /commit request. Keeps each JSON
// body well under the 4.5MB limit even for wide invoice rows.
export const COMMIT_CHUNK = 1_000

// How many rows the commit route batches into a single Supabase insert.
export const INSERT_CHUNK = 500
