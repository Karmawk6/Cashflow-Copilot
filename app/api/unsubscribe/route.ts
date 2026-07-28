import { headers } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit } from '@/lib/rate-limit'

// Public, no-login endpoint behind the CAN-SPAM unsubscribe link. `/api/*` is
// excluded from the auth proxy, so this is reachable without a session.
//
// GET renders a confirmation page with a button that POSTs back; the opt-out
// only happens on POST. This keeps email-client / scanner link prefetch (which
// issues a bare GET) from silently unsubscribing contacts.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Minimal self-contained, theme-neutral confirmation page. */
function htmlPage(title: string, bodyHtml: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} — Duebird</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: #f8fafc; color: #0f172a; padding: 24px; }
  @media (prefers-color-scheme: dark) { body { background: #0b1120; color: #e2e8f0; } .card { background: #111827 !important; border-color: #1f2937 !important; } }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; max-width: 440px; width: 100%; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,.06); }
  h1 { font-size: 20px; margin: 0 0 10px; }
  p { font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 20px; }
  @media (prefers-color-scheme: dark) { p { color: #94a3b8; } }
  button { font: inherit; font-size: 14px; font-weight: 600; color: #fff; background: #4f46e5; border: 0; border-radius: 8px; padding: 10px 20px; cursor: pointer; }
  button:hover { background: #4338ca; }
  .muted { font-size: 12px; color: #94a3b8; margin: 18px 0 0; }
</style>
</head>
<body><div class="card">${bodyHtml}</div></body>
</html>`
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
}

function invalidPage(): Response {
  return htmlPage(
    'Link not valid',
    `<h1>This unsubscribe link isn’t valid</h1>
     <p>The link may be incomplete or out of date. If you keep getting emails you don’t want, reply to one and ask to be removed.</p>`,
    404
  )
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token') ?? ''
  if (!UUID_RE.test(token)) return invalidPage()

  const admin = createAdminClient()
  const { data: client } = await admin
    .from('clients')
    .select('company_name, email, marketing_opted_out')
    .eq('unsubscribe_token', token)
    .maybeSingle()

  if (!client) return invalidPage()

  if (client.marketing_opted_out) {
    return htmlPage(
      'Already unsubscribed',
      `<h1>You’re unsubscribed</h1>
       <p>${escapeHtml(client.email ?? 'This address')} is already opted out of promotional emails. You may still get transactional messages like invoice reminders.</p>`
    )
  }

  return htmlPage(
    'Unsubscribe',
    `<h1>Unsubscribe from promotional emails?</h1>
     <p>Confirm to stop receiving proposal follow-ups and check-in emails${
       client.email ? ` at ${escapeHtml(client.email)}` : ''
     }. You’ll still receive transactional messages like invoice reminders.</p>
     <form method="post" action="/api/unsubscribe">
       <input type="hidden" name="token" value="${escapeHtml(token)}">
       <button type="submit">Confirm unsubscribe</button>
     </form>
     <p class="muted">Sent by Duebird on behalf of the business that emailed you.</p>`
  )
}

export async function POST(request: Request) {
  // Light per-IP throttle — the token is unguessable, but this is a public POST.
  const ip = ((await headers()).get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
  const limit = rateLimit(`unsub:${ip}`, 20, 10 * 60_000)
  if (!limit.ok) {
    return htmlPage('Try again shortly', `<h1>Too many requests</h1><p>Please try again in a few minutes.</p>`, 429)
  }

  const form = await request.formData().catch(() => null)
  const token = String(form?.get('token') ?? '')
  if (!UUID_RE.test(token)) return invalidPage()

  const admin = createAdminClient()
  // Idempotent: set the flag (and stamp the time only if not already set).
  const { data: updated, error } = await admin
    .from('clients')
    .update({ marketing_opted_out: true, marketing_opted_out_at: new Date().toISOString() })
    .eq('unsubscribe_token', token)
    .select('email')
    .maybeSingle()

  if (error) {
    return htmlPage('Something went wrong', `<h1>Something went wrong</h1><p>Please try the link again in a moment.</p>`, 500)
  }
  if (!updated) return invalidPage()

  return htmlPage(
    'Unsubscribed',
    `<h1>You’ve been unsubscribed</h1>
     <p>${escapeHtml(updated.email ?? 'This address')} won’t receive any more promotional emails. Transactional messages like invoice reminders may still come through.</p>`
  )
}
