import { NextRequest, NextResponse } from 'next/server'
import { createClient, getOrganization, getUser } from '@/lib/supabase/server'
import { exchangeCodeForTokens } from '@/lib/quickbooks/oauth'
import { encryptToken } from '@/lib/quickbooks/crypto'

function settingsRedirect(request: NextRequest, param: string) {
  const response = NextResponse.redirect(new URL(`/settings?quickbooks=${param}`, request.url))
  response.cookies.delete('quickbooks_oauth_state')
  return response
}

export async function GET(request: NextRequest) {
  const user = await getUser()
  if (!user) return NextResponse.redirect(new URL('/login', request.url))

  const org = await getOrganization()
  if (!org || !org.quickbooks_sync_enabled) return settingsRedirect(request, 'error')

  const params = request.nextUrl.searchParams
  const code = params.get('code')
  const state = params.get('state')
  // QBO returns the company (realm) id on the callback — Gmail has no equivalent.
  const realmId = params.get('realmId')
  const expectedState = request.cookies.get('quickbooks_oauth_state')?.value

  // User cancelled Intuit's consent screen, or the callback is missing essentials.
  if (params.get('error') || !code || !realmId) return settingsRedirect(request, 'cancelled')
  if (!state || !expectedState || state !== expectedState) {
    return settingsRedirect(request, 'error')
  }

  try {
    const origin = new URL(request.url).origin
    const tokens = await exchangeCodeForTokens(code, `${origin}/api/quickbooks/callback`)

    const supabase = await createClient()
    // Tokens are encrypted at rest; only ever decrypted server-side.
    const { error } = await supabase.from('quickbooks_connections').upsert(
      {
        organization_id: org.id,
        realm_id: realmId,
        access_token: encryptToken(tokens.access_token),
        refresh_token: encryptToken(tokens.refresh_token),
        token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        status: 'active',
        connected_by: user.id,
      },
      { onConflict: 'organization_id' }
    )

    if (error) return settingsRedirect(request, 'error')
    return settingsRedirect(request, 'connected')
  } catch (err) {
    console.error('QuickBooks OAuth callback failed:', err)
    return settingsRedirect(request, 'error')
  }
}
