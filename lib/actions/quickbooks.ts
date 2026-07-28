'use server'

import { revalidatePath } from 'next/cache'
import { getOrgContext } from '@/lib/supabase/guards'
import { createAdminClient } from '@/lib/supabase/admin'
import { revokeToken } from '@/lib/quickbooks/oauth'
import { decryptToken } from '@/lib/quickbooks/crypto'
import { syncQuickbooksOrg } from '@/lib/quickbooks/sync'

/** On-demand "Sync now". Uses the admin client so tokens are decrypted and used
 *  server-side only — they never reach the browser. */
export async function syncQuickbooksNowAction() {
  const { org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }
  if (!org.quickbooks_sync_enabled) return { error: 'QuickBooks sync is not enabled for this workspace' }

  try {
    const admin = createAdminClient()
    const result = await syncQuickbooksOrg(admin, org.id)
    if (!result.connected) return { error: 'QuickBooks is not connected' }
    revalidatePath('/settings')
    revalidatePath('/invoices')
    return { success: true }
  } catch (err) {
    console.error('QuickBooks sync failed:', err)
    return { error: 'Sync failed — the connection may need reconnecting' }
  }
}

/** Disconnect: revoke tokens and drop the connection, but KEEP already-imported
 *  invoices. Syncing simply stops. */
export async function disconnectQuickbooksAction() {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const { data: connection } = await supabase
    .from('quickbooks_connections')
    .select('id, refresh_token')
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!connection) return { error: 'No QuickBooks connection found' }

  try {
    await revokeToken(decryptToken(connection.refresh_token))
  } catch {
    // best-effort — token will expire on its own
  }

  const { error } = await supabase.from('quickbooks_connections').delete().eq('id', connection.id)
  if (error) return { error: error.message }

  revalidatePath('/settings')
  return { success: true }
}

/** Resolve a pending customer link to an existing client or a newly created one
 *  (user-initiated — never silent), then import that customer's invoices now. */
export async function resolveCustomerLinkAction(
  linkId: string,
  resolution: { existingClientId?: string; newClient?: { company_name: string; email?: string } }
) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const { data: link } = await supabase
    .from('quickbooks_customer_links')
    .select('id')
    .eq('id', linkId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!link) return { error: 'Customer link not found' }

  let clientId = resolution.existingClientId ?? null
  if (!clientId && resolution.newClient) {
    const companyName = resolution.newClient.company_name?.trim()
    if (!companyName) return { error: 'Company name is required' }
    const { data: created, error: createErr } = await supabase
      .from('clients')
      .insert({
        organization_id: org.id,
        company_name: companyName,
        email: resolution.newClient.email?.trim() || null,
        status: 'active',
      })
      .select('id')
      .single()
    if (createErr || !created) return { error: createErr?.message ?? 'Could not create client' }
    clientId = created.id
  }
  if (!clientId) return { error: 'Choose an existing client or create a new one' }

  const { error: updateErr } = await supabase
    .from('quickbooks_customer_links')
    .update({ client_id: clientId, status: 'matched' })
    .eq('id', link.id)
  if (updateErr) return { error: updateErr.message }

  // Import this customer's invoices immediately; if it fails, the next scheduled
  // sync will pick them up now that the link is matched.
  try {
    await syncQuickbooksOrg(createAdminClient(), org.id)
  } catch (err) {
    console.error('Post-resolve QuickBooks sync failed:', err)
  }

  revalidatePath('/settings')
  revalidatePath('/invoices')
  return { success: true }
}
