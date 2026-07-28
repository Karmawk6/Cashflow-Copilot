'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getUser } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPlatformAdmin } from '@/lib/auth/admin'
import type { ActionState } from '@/types/database'

const emailSchema = z.string().email('Enter a valid email address')

/** Record an allowlist add/revoke. Best-effort — never fails the main op.
 *  Uses the service-role client, so the actor is captured explicitly (there's
 *  no auth.uid() to read). */
async function logAllowlistAction(
  action: 'added' | 'revoked',
  targetEmail: string,
  actor: { id: string; email?: string | null }
) {
  try {
    const admin = createAdminClient()
    await admin.from('approved_email_audit').insert({
      actor_id: actor.id,
      actor_email: actor.email ?? null,
      action,
      target_email: targetEmail,
    })
  } catch {
    console.error('Failed to log allowlist action')
  }
}

/** Add an email to the signup allowlist. Founder-only. */
export async function addApprovedEmailAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  if (!(await isPlatformAdmin())) return { error: 'Not authorized' }
  const user = await getUser()
  if (!user) return { error: 'Not authorized' }

  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: parsed.error.issues[0].message }

  const email = parsed.data.trim().toLowerCase()
  const note = (formData.get('note') as string)?.trim() || null

  const admin = createAdminClient()
  const { error } = await admin
    .from('approved_emails')
    .insert({ email, note, added_by: user.id })

  if (error) {
    // 23505 = unique_violation on the email PK.
    if (error.code === '23505') return { error: 'That email is already approved.' }
    return { error: error.message }
  }

  await logAllowlistAction('added', email, user)
  revalidatePath('/admin')
  return { success: true }
}

/** Remove an email from the signup allowlist (hard delete). Founder-only.
 *  The audit trail preserves the full history. */
export async function revokeApprovedEmailAction(email: string) {
  if (!(await isPlatformAdmin())) return { error: 'Not authorized' }
  const user = await getUser()
  if (!user) return { error: 'Not authorized' }

  const normalized = email.trim().toLowerCase()
  if (!normalized) return { error: 'No email specified' }

  const admin = createAdminClient()
  const { error } = await admin.from('approved_emails').delete().eq('email', normalized)
  if (error) return { error: error.message }

  await logAllowlistAction('revoked', normalized, user)
  revalidatePath('/admin')
  return { success: true }
}
