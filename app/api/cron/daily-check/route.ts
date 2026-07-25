import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { jsonError } from '@/lib/api/http'
import { sweepOrg } from '@/lib/follow-up-engine/sweep'
import { syncQuickbooksOrg } from '@/lib/quickbooks/sync'

// Vercel Cron: configured in vercel.json, runs daily.
// Vercel sends `Authorization: Bearer ${CRON_SECRET}`; the x-cron-secret header
// is kept for manual/legacy invocation.

export async function GET(request: Request) {
  // Fail closed: never run without a configured, matching secret.
  const secret = process.env.CRON_SECRET
  const bearer = request.headers.get('authorization')
  const legacy = request.headers.get('x-cron-secret')
  if (!secret || (bearer !== `Bearer ${secret}` && legacy !== secret)) {
    return jsonError('Unauthorized', 401)
  }

  // The cron has no user session, so RLS would hide every row from the anon
  // key. It must use the service-role key (server-only env var).
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonError('SUPABASE_SERVICE_ROLE_KEY is not set — the cron cannot read any data without it', 500)
  }

  const supabase = createAdminClient()

  const { data: organizations } = await supabase.from('organizations').select('id, quickbooks_sync_enabled')
  if (!organizations) return NextResponse.json({ processed: 0 })

  let totalCreated = 0
  let totalUpdated = 0
  let totalGenerated = 0
  let qboImported = 0
  let qboUpdated = 0

  for (const org of organizations) {
    const { created, updated, generated } = await sweepOrg(supabase, org.id, { includeRecurring: true })
    totalCreated += created
    totalUpdated += updated
    totalGenerated += generated

    // Piggyback the daily QBO import for pilot workspaces with a connection.
    // Per-org try/catch so one bad connection never aborts the whole cron.
    if (org.quickbooks_sync_enabled) {
      try {
        const qbo = await syncQuickbooksOrg(supabase, org.id)
        qboImported += qbo.imported
        qboUpdated += qbo.updated
      } catch (err) {
        console.error(`QuickBooks sync failed for org ${org.id}:`, err)
      }
    }
  }

  return NextResponse.json({
    ok: true,
    organizations: organizations.length,
    invoicesGenerated: totalGenerated,
    followUpsCreated: totalCreated,
    recordsUpdated: totalUpdated,
    quickbooksImported: qboImported,
    quickbooksUpdated: qboUpdated,
    timestamp: new Date().toISOString(),
  })
}
