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

/** Item 15 — snooze one queue item until `snoozedUntil`. The item leaves the
 *  working queue (a read-time check on the follow-ups page — no status change,
 *  so the sweep's dedup still blocks duplicates and the paid/do-not-chase
 *  triggers still retire it) and resurfaces automatically on that date. Snoozing
 *  does NOT touch escalation: the page shows the higher of the frozen and live
 *  priority when the item returns. Distinct from skip (dismiss for today) and
 *  the client-level pause (all items for a client). */
export async function snoozeFollowUpAction(id: string, snoozedUntil: string, preset?: string) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const until = new Date(snoozedUntil)
  if (Number.isNaN(until.getTime()) || until.getTime() <= Date.now()) {
    return { error: 'Choose a date in the future' }
  }

  const { data: event } = await supabase
    .from('follow_up_events')
    .select('id, client:clients(company_name)')
    .eq('id', id)
    .eq('organization_id', org.id)
    .single()
  if (!event) return { error: 'Follow-up not found' }

  const snoozedAt = new Date().toISOString()
  const { error } = await supabase
    .from('follow_up_events')
    .update({ snoozed_until: until.toISOString(), snoozed_at: snoozedAt })
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  const company = (event.client as unknown as { company_name?: string } | null)?.company_name
  const days = Math.ceil((until.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  await logActivity({
    orgId: org.id,
    type: 'followup_snoozed',
    entityType: 'follow_up',
    entityId: id,
    description: `Snoozed follow-up${company ? ` for ${company}` : ''} until ${until.toISOString().split('T')[0]}`,
    metadata: { snoozed_until: until.toISOString(), snoozed_at: snoozedAt, days, preset: preset ?? null },
  })

  revalidatePath('/follow-ups')
  revalidatePath('/dashboard')
  return { success: true }
}

/** Bring a snoozed item back to the queue now. Sets snoozed_until to the present
 *  (not null) so the "Snoozed on {date}" marker and history stay coherent — it
 *  reads as "resurfaced" immediately. */
export async function unsnoozeFollowUpAction(id: string) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const { data: event } = await supabase
    .from('follow_up_events')
    .select('id, client:clients(company_name)')
    .eq('id', id)
    .eq('organization_id', org.id)
    .single()
  if (!event) return { error: 'Follow-up not found' }

  const { error } = await supabase
    .from('follow_up_events')
    .update({ snoozed_until: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  const company = (event.client as unknown as { company_name?: string } | null)?.company_name
  await logActivity({
    orgId: org.id,
    type: 'followup_unsnoozed',
    entityType: 'follow_up',
    entityId: id,
    description: `Brought snoozed follow-up${company ? ` for ${company}` : ''} back to the queue`,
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
