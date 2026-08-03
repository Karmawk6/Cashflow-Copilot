'use server'

import { redirect } from 'next/navigation'
import { createClient, getOrganization, getUser } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionState } from '@/types/database'

/**
 * Permanently delete the current owner's account and their entire workspace.
 *
 * Owner-only, and refused while teammates remain: deleting the workspace wipes
 * all shared data (clients, proposals, invoices, follow-ups), so the owner must
 * remove teammates in the Team section first.
 */
export async function deleteAccount(): Promise<ActionState> {
  const supabase = await createClient()
  const [user, org] = await Promise.all([getUser(), getOrganization()])
  if (!user) redirect('/login')

  if (!org || org.owner_id !== user.id) {
    return { error: 'Only the workspace owner can delete the account' }
  }

  // RLS lets the owner read teammates but not delete auth users, so the teardown
  // runs through the service-role client after the owner check above.
  const admin = createAdminClient()

  // Defense in depth: the UI also blocks this, but re-check server-side that no
  // teammates would be caught in the workspace wipe.
  const { count, error: countError } = await admin
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', org.id)
    .neq('id', user.id)
  if (countError) return { error: 'Could not delete the account. Please try again.' }
  if ((count ?? 0) > 0) {
    return { error: 'Remove all teammates before deleting the workspace.' }
  }

  // Delete the org row FIRST — it cascades every org-owned table (clients,
  // proposals, invoices, follow-ups, rules, activities, connections, ...) — then
  // delete the auth user, which cascades the owner's profile and gmail connection.
  // This order mirrors the proven destroyE2eWorkspace teardown and does not depend
  // on organizations.owner_id being ON DELETE CASCADE in the live DB (migrations
  // here are applied by hand, so schema.sql is not a guarantee); deleting the user
  // first would throw an FK violation if that cascade were ever absent.
  const { error: orgError } = await admin.from('organizations').delete().eq('id', org.id)
  if (orgError) return { error: 'Could not delete the workspace. Please try again.' }

  const { error: userError } = await admin.auth.admin.deleteUser(user.id)
  if (userError) return { error: 'Could not delete the account. Please try again.' }

  // Best-effort: clear the now-stale session cookie. Never let a signOut hiccup
  // strand the user with the account already gone but no redirect.
  try {
    await supabase.auth.signOut()
  } catch {
    /* ignore — the account is deleted; the redirect below still lands on /login */
  }

  redirect('/login?notice=account_deleted')
}
