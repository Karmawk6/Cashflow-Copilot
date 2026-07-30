'use server'

import { revalidatePath } from 'next/cache'
import { requireOrgOrRedirect } from '@/lib/supabase/guards'
import { getUser } from '@/lib/supabase/server'
import { parseOrgSettings } from '@/types/database'
import type { Json, OrgSettings } from '@/types/database'

/** Onboarding state lives in organizations.settings (JSONB), which only the
 *  owner can write (RLS). Every mutation here read-merge-writes so it never
 *  clobbers sibling keys, and no-ops for non-owners rather than erroring. */
async function ownerContext() {
  const { supabase, org } = await requireOrgOrRedirect('/login')
  const user = await getUser()
  if (!user || org.owner_id !== user.id) return null
  return { supabase, org, settings: parseOrgSettings(org.settings) }
}

async function writeSettings(
  supabase: Awaited<ReturnType<typeof requireOrgOrRedirect>>['supabase'],
  orgId: string,
  next: OrgSettings
) {
  return supabase.from('organizations').update({ settings: next as unknown as Json }).eq('id', orgId)
}

/** Hide the checklist for good — on manual dismiss or once all four steps are
 *  done (reason distinguishes the two, for later analytics). */
export async function dismissOnboardingChecklist(reason: 'completed' | 'dismissed') {
  const ctx = await ownerContext()
  if (!ctx) return
  const { supabase, org, settings } = ctx
  if (settings.onboarding?.dismissed_at) return // already hidden

  const next: OrgSettings = {
    ...settings,
    onboarding: {
      ...settings.onboarding,
      dismissed_at: new Date().toISOString(),
      dismissed_reason: reason,
    },
  }
  const { error } = await writeSettings(supabase, org.id, next)
  if (error) {
    console.error('Failed to dismiss onboarding checklist', error)
    return { error: 'Could not update the checklist' }
  }
  revalidatePath('/dashboard')
}

/** Mark email templates as reviewed on the owner's first visit to /templates.
 *  Idempotent: no write once already stamped. */
export async function markTemplatesReviewed() {
  const ctx = await ownerContext()
  if (!ctx) return
  const { supabase, org, settings } = ctx
  if (settings.onboarding?.templates_reviewed_at) return

  const next: OrgSettings = {
    ...settings,
    onboarding: {
      ...settings.onboarding,
      templates_reviewed_at: new Date().toISOString(),
    },
  }
  const { error } = await writeSettings(supabase, org.id, next)
  if (error) {
    console.error('Failed to mark templates reviewed', error)
    return
  }
  revalidatePath('/dashboard')
}

/** Workspace-level default payment link (onboarding step 2). Empty clears it. */
export async function saveDefaultPaymentLink(link: string) {
  const ctx = await ownerContext()
  if (!ctx) return { error: 'Only the workspace owner can change this' }
  const { supabase, org, settings } = ctx

  const next: OrgSettings = {
    ...settings,
    default_payment_link: link.trim() || null,
  }
  const { error } = await writeSettings(supabase, org.id, next)
  if (error) {
    console.error('Failed to save default payment link', error)
    return { error: 'Could not save the payment link' }
  }
  revalidatePath('/dashboard')
  revalidatePath('/settings')
}
