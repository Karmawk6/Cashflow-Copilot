// Intuit OAuth2 for QuickBooks Online — no SDK, just the OAuth + revoke endpoints.
// Mirrors lib/gmail/oauth.ts. Two differences from Gmail: the token endpoint uses
// HTTP Basic auth (client id/secret), and every refresh returns a ROTATED refresh
// token that must be persisted (see lib/quickbooks/connection.ts).

const INTUIT_AUTH_URL = 'https://appcenter.intuit.com/connect/oauth2'
const INTUIT_TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer'
const INTUIT_REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke'

// Read-only accounting scope — enough to query invoices + customers.
export const QUICKBOOKS_SCOPE = 'com.intuit.quickbooks.accounting'

export function quickbooksConfigured(): boolean {
  return Boolean(process.env.QUICKBOOKS_CLIENT_ID && process.env.QUICKBOOKS_CLIENT_SECRET)
}

export function buildQuickbooksAuthUrl(redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.QUICKBOOKS_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: QUICKBOOKS_SCOPE,
    state,
  })
  return `${INTUIT_AUTH_URL}?${params}`
}

export interface QboTokenResponse {
  access_token: string
  refresh_token: string
  expires_in: number
  x_refresh_token_expires_in?: number
  token_type?: string
}

function basicAuthHeader(): string {
  const creds = `${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`
  return `Basic ${Buffer.from(creds).toString('base64')}`
}

export async function exchangeCodeForTokens(code: string, redirectUri: string): Promise<QboTokenResponse> {
  const res = await fetch(INTUIT_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Authorization: basicAuthHeader(),
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
  })
  if (!res.ok) {
    throw new Error(`Intuit token exchange failed: ${(await res.text()).slice(0, 200)}`)
  }
  return res.json()
}

// QBO rotates the refresh token: the response's refresh_token replaces the old one.
export async function refreshAccessToken(refreshToken: string): Promise<QboTokenResponse> {
  const res = await fetch(INTUIT_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Authorization: basicAuthHeader(),
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  })
  if (!res.ok) {
    throw new Error(`Intuit token refresh failed: ${(await res.text()).slice(0, 200)}`)
  }
  return res.json()
}

/** Best-effort revoke on disconnect; a failure here never blocks the user. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await fetch(INTUIT_REVOKE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: basicAuthHeader(),
      },
      body: JSON.stringify({ token }),
    })
  } catch {
    // ignore — tokens expire on their own
  }
}
