import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { getOrganization, getUser } from '@/lib/supabase/server'
import { buildQuickbooksAuthUrl, quickbooksConfigured } from '@/lib/quickbooks/oauth'

// Mirrors app/api/gmail/connect. /api/* is excluded from proxy auth, so this
// route (and the callback) handle their own auth.
export async function GET(request: Request) {
  const user = await getUser()
  if (!user) return NextResponse.redirect(new URL('/login', request.url))

  const org = await getOrganization()
  // Pilots only: server-side gate, not just a hidden button.
  if (!org || !org.quickbooks_sync_enabled) {
    return NextResponse.redirect(new URL('/settings', request.url))
  }
  if (!quickbooksConfigured()) {
    return NextResponse.redirect(new URL('/settings?quickbooks=not_configured', request.url))
  }

  // Same-origin redirect URI keeps localhost and production working with one
  // code path; both URIs must be registered in the Intuit developer console.
  const origin = new URL(request.url).origin
  const redirectUri = `${origin}/api/quickbooks/callback`
  const state = randomBytes(16).toString('hex')

  const response = NextResponse.redirect(buildQuickbooksAuthUrl(redirectUri, state))
  response.cookies.set('quickbooks_oauth_state', state, {
    httpOnly: true,
    secure: origin.startsWith('https'),
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })
  return response
}
