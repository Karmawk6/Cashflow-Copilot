'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getOrgContext, requireOrgOrRedirect } from '@/lib/supabase/guards'
import { logActivity } from './activities'
import type { ActionState, ClientStatus } from '@/types/database'

export async function createClientAction(_prevState: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, org } = await requireOrgOrRedirect('/login')

  const data = {
    organization_id: org.id,
    company_name: formData.get('company_name') as string,
    contact_name: (formData.get('contact_name') as string) || null,
    email: (formData.get('email') as string) || null,
    phone: (formData.get('phone') as string) || null,
    website: (formData.get('website') as string) || null,
    status: ((formData.get('status') as ClientStatus) || 'active'),
    notes: (formData.get('notes') as string) || null,
  }

  if (!data.company_name) return { error: 'Company name is required' }

  const { data: client, error } = await supabase.from('clients').insert(data).select().single()
  if (error) return { error: error.message }

  await logActivity({
    orgId: org.id,
    type: 'client_created',
    entityType: 'client',
    entityId: client.id,
    description: `Created client: ${client.company_name}`,
  })

  revalidatePath('/clients')
  redirect('/clients')
}

export async function updateClientAction(id: string, _prevState: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, org } = await requireOrgOrRedirect('/login')

  const data = {
    company_name: formData.get('company_name') as string,
    contact_name: (formData.get('contact_name') as string) || null,
    email: (formData.get('email') as string) || null,
    phone: (formData.get('phone') as string) || null,
    website: (formData.get('website') as string) || null,
    status: ((formData.get('status') as ClientStatus) || 'active'),
    notes: (formData.get('notes') as string) || null,
  }

  const { error } = await supabase
    .from('clients')
    .update(data)
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  await logActivity({
    orgId: org.id,
    type: 'client_updated',
    entityType: 'client',
    entityId: id,
    description: `Updated client: ${data.company_name}`,
  })

  revalidatePath('/clients')
  revalidatePath(`/clients/${id}`)
  redirect(`/clients/${id}`)
}

export async function deleteClientAction(id: string) {
  const { supabase, org } = await requireOrgOrRedirect('/login')

  await supabase.from('clients').delete().eq('id', id).eq('organization_id', org.id)

  revalidatePath('/clients')
  redirect('/clients')
}

function revalidateClientSurfaces(id: string) {
  revalidatePath('/follow-ups')
  revalidatePath('/clients')
  revalidatePath(`/clients/${id}`)
  revalidatePath('/dashboard')
}

/** "Client replied — pause": suppress all new follow-ups until pausedUntil.
 *  Existing pending items are hidden in the UI, not deleted, so they resurface
 *  automatically when the pause expires (a read-time check — no cron needed). */
export async function pauseClientAction(id: string, pausedUntil: string, reason?: string) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const until = new Date(pausedUntil)
  if (Number.isNaN(until.getTime()) || until.getTime() <= Date.now()) {
    return { error: 'Choose a date in the future' }
  }

  const { data: client } = await supabase
    .from('clients')
    .select('company_name')
    .eq('id', id)
    .eq('organization_id', org.id)
    .single()
  if (!client) return { error: 'Client not found' }

  const trimmedReason = reason?.trim() || null
  const { error } = await supabase
    .from('clients')
    .update({ paused_until: until.toISOString(), pause_reason: trimmedReason })
    .eq('id', id)
    .eq('organization_id', org.id)
  if (error) return { error: error.message }

  const days = Math.ceil((until.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  await logActivity({
    orgId: org.id,
    type: 'client_paused',
    entityType: 'client',
    entityId: id,
    description: `Paused follow-ups for ${client.company_name} until ${until.toISOString().split('T')[0]}`,
    metadata: { paused_until: until.toISOString(), days, reason: trimmedReason },
  })

  revalidateClientSurfaces(id)
  return { success: true }
}

export async function resumeClientAction(id: string) {
  const { supabase, org } = await getOrgContext()
  if (!org) return { error: 'Not authenticated' }

  const { data: client } = await supabase
    .from('clients')
    .select('company_name, paused_until')
    .eq('id', id)
    .eq('organization_id', org.id)
    .single()
  if (!client) return { error: 'Client not found' }

  const { error } = await supabase
    .from('clients')
    .update({ paused_until: null, pause_reason: null })
    .eq('id', id)
    .eq('organization_id', org.id)
  if (error) return { error: error.message }

  await logActivity({
    orgId: org.id,
    type: 'client_resumed',
    entityType: 'client',
    entityId: id,
    description: `Resumed follow-ups for ${client.company_name}`,
    metadata: {
      paused_until_was: client.paused_until,
      resumed_early: client.paused_until ? new Date(client.paused_until) > new Date() : false,
    },
  })

  revalidateClientSurfaces(id)
  return { success: true }
}
