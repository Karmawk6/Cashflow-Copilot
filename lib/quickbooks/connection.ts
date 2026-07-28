import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, QuickbooksConnection } from '@/types/database'
import { refreshAccessToken } from './oauth'
import { decryptToken, encryptToken } from './crypto'

/**
 * A decrypted access token valid for at least the next minute, refreshing (and
 * persisting) if not. Mirrors lib/gmail/send.ts:freshAccessToken with two QBO
 * specifics: tokens are stored encrypted (decrypt on read, re-encrypt on write),
 * and QBO rotates the refresh token on every refresh so the new one is persisted.
 * A failed refresh flags the connection 'error' so Settings can prompt reconnect.
 */
export async function getFreshAccessToken(
  supabase: SupabaseClient<Database>,
  connection: QuickbooksConnection
): Promise<string> {
  if (new Date(connection.token_expires_at).getTime() > Date.now() + 60_000) {
    return decryptToken(connection.access_token)
  }
  try {
    const refreshed = await refreshAccessToken(decryptToken(connection.refresh_token))
    await supabase
      .from('quickbooks_connections')
      .update({
        access_token: encryptToken(refreshed.access_token),
        refresh_token: encryptToken(refreshed.refresh_token),
        token_expires_at: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
        status: 'active',
      })
      .eq('id', connection.id)
    return refreshed.access_token
  } catch (err) {
    await supabase.from('quickbooks_connections').update({ status: 'error' }).eq('id', connection.id)
    throw err
  }
}
