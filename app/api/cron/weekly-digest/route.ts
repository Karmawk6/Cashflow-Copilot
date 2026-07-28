import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { jsonError } from '@/lib/api/http'
import { sendWeeklyDigestForOrg } from '@/lib/follow-up-engine/digest'

// Vercel Cron: configured in vercel.json, runs Mondays 12:00 UTC.
// Vercel sends `Authorization: Bearer ${CRON_SECRET}`; the x-cron-secret header
// is kept for manual/legacy invocation. Same guard as the daily-check cron.
//
// TODO: per-workspace timezones — workspaces have no timezone concept yet, so
// everyone gets the digest at a fixed 12:00 UTC. Add a per-org tz and shard the
// cron by hour when that lands.

export async function GET(request: Request) {
  // Fail closed: never run without a configured, matching secret.
  const secret = process.env.CRON_SECRET
  const bearer = request.headers.get('authorization')
  const legacy = request.headers.get('x-cron-secret')
  if (!secret || (bearer !== `Bearer ${secret}` && legacy !== secret)) {
    return jsonError('Unauthorized', 401)
  }

  // No user session — the cron must use the service-role key or RLS hides
  // every row from it.
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonError('SUPABASE_SERVICE_ROLE_KEY is not set — the cron cannot read any data without it', 500)
  }

  const supabase = createAdminClient()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://duebird.io'

  const { data: organizations } = await supabase.from('organizations').select('id, name')
  if (!organizations) return NextResponse.json({ processed: 0 })

  let emailsSent = 0
  let workspacesDigested = 0
  let workspacesSkippedEmpty = 0

  for (const org of organizations) {
    // Per-org try/catch so one bad workspace never aborts the whole run.
    try {
      const result = await sendWeeklyDigestForOrg(supabase, { id: org.id, name: org.name }, { appUrl })
      if (result.empty) {
        workspacesSkippedEmpty++
      } else {
        workspacesDigested++
        emailsSent += result.recipients.length
      }
    } catch (err) {
      console.error(`Weekly digest failed for org ${org.id}:`, err)
    }
  }

  return NextResponse.json({
    ok: true,
    organizations: organizations.length,
    workspacesDigested,
    workspacesSkippedEmpty,
    emailsSent,
    timestamp: new Date().toISOString(),
  })
}
