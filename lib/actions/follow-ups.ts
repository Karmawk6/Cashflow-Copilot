'use server'

import { revalidatePath } from 'next/cache'
import { getOrgContext } from '@/lib/supabase/guards'
import { logActivity } from './activities'
import { sweepOrg } from '@/lib/follow-up-engine/sweep'
import type { Database, FollowUpEventStatus, Priority } from '@/types/database'

export async function updateFollowUpStatusAction(id: string, status: FollowUpEventStatus) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const update: Database['public']['Tables']['follow_up_events']['Update'] = { status }
  if (status === 'sent' || status === 'completed') {
    update.sent_at = new Date().toISOString()
  }

  const { error } = await supabase
    .from('follow_up_events')
    .update(update)
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  const activityType = status === 'completed' ? 'followup_completed' : 'followup_skipped'
  await logActivity({
    orgId: org.id,
    type: activityType,
    entityType: 'follow_up',
    entityId: id,
    description: `Follow-up marked as ${status}`,
  })

  revalidatePath('/follow-ups')
  revalidatePath('/dashboard')
  return { success: true }
}

export async function updateFollowUpPriorityAction(id: string, priority: Priority) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const { error } = await supabase
    .from('follow_up_events')
    .update({ priority })
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath('/follow-ups')
  revalidatePath('/dashboard')
  return { success: true }
}

export async function runFollowUpEngineAction() {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  // Same per-org sweep the daily cron runs (minus recurring generation, which
  // stays cron-owned) — keeps status fresh, respects pauses, and dedups.
  const { created } = await sweepOrg(supabase, org.id)

  revalidatePath('/follow-ups')
  revalidatePath('/dashboard')
  return { created }
}
