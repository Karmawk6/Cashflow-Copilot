import { getUser } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Is the current user a platform admin (the founder)?
 *
 * `is_platform_admin` is settable only via migration/seed. We read it with the
 * service-role client keyed on the authenticated user's id — never trusting a
 * client-supplied value and sidestepping any profiles-RLS ambiguity. Reused by
 * the /admin page gate, the sidebar link, and every allowlist server action
 * (server actions are independently invokable, so each must re-check).
 */
export async function isPlatformAdmin(): Promise<boolean> {
  const user = await getUser()
  if (!user) return false

  const admin = createAdminClient()
  const { data } = await admin
    .from('profiles')
    .select('is_platform_admin')
    .eq('id', user.id)
    .maybeSingle()

  return Boolean(data?.is_platform_admin)
}
