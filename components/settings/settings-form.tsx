'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { parseOrgSettings } from '@/types/database'
import type { Organization, Profile, FollowUpRule } from '@/types/database'
import type { User } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { saveDefaultPaymentLink } from '@/lib/actions/onboarding'

interface SettingsFormProps {
  user: User
  profile: Profile | null
  org: Organization | null
  followUpRules: FollowUpRule[]
}

export function SettingsForm({ user, profile, org, followUpRules }: SettingsFormProps) {
  const [isPending, startTransition] = useTransition()

  const saveProfile = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase
        .from('profiles')
        .update({
          full_name: form.get('full_name') as string,
          weekly_digest_opt_in: form.get('weekly_digest_opt_in') === 'on',
        })
        .eq('id', user.id)
      if (error) toast.error('Failed to save profile')
      else toast.success('Profile updated')
    })
  }

  const saveOrg = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!org) return
    const form = new FormData(e.currentTarget)
    const rawMinDays = parseInt(form.get('min_days_between_contacts') as string)
    const minDays = Number.isNaN(rawMinDays) ? 0 : Math.min(14, Math.max(0, rawMinDays))
    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase
        .from('organizations')
        .update({
          name: form.get('org_name') as string,
          min_days_between_contacts: minDays,
          business_address: (form.get('business_address') as string)?.trim() || null,
        })
        .eq('id', org.id)
      // The default payment link lives in the settings JSONB (owner-only, RLS),
      // so it goes through a server action that read-merge-writes.
      const linkResult = await saveDefaultPaymentLink((form.get('default_payment_link') as string) ?? '')
      if (error || linkResult?.error) toast.error(linkResult?.error ?? 'Failed to save')
      else toast.success('Organization updated')
    })
  }

  const saveFollowUpRules = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!org) return
    const form = new FormData(e.currentTarget)
    startTransition(async () => {
      const supabase = createClient()
      const ruleTypes = ['proposal', 'invoice', 'ghosted_lead'] as const
      for (const type of ruleTypes) {
        const existing = followUpRules.find(r => r.type === type)
        const data = {
          organization_id: org.id,
          type,
          days_until_followup: parseInt(form.get(`${type}_days_until_followup`) as string) || 3,
          days_until_escalate: parseInt(form.get(`${type}_days_until_escalate`) as string) || 7,
          days_until_critical: parseInt(form.get(`${type}_days_until_critical`) as string) || 14,
        }
        if (existing) {
          await supabase.from('follow_up_rules').update(data).eq('id', existing.id)
        } else {
          await supabase.from('follow_up_rules').insert(data)
        }
      }
      toast.success('Follow-up rules saved')
    })
  }

  const ruleFor = (type: string) => followUpRules.find(r => r.type === type)

  return (
    <div className="space-y-6">
      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Profile</CardTitle>
          <CardDescription>Your personal account information</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="full_name">Full name</Label>
              <Input id="full_name" name="full_name" defaultValue={profile?.full_name ?? ''} placeholder="Your name" />
            </div>
            <div className="space-y-1.5">
              <Label>Email</Label>
              <Input value={user.email ?? ''} disabled />
            </div>
            <div className="flex items-start gap-2.5 pt-1">
              <input
                id="weekly_digest_opt_in"
                name="weekly_digest_opt_in"
                type="checkbox"
                defaultChecked={profile?.weekly_digest_opt_in ?? true}
                className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
              />
              <div className="space-y-0.5">
                <Label htmlFor="weekly_digest_opt_in" className="font-normal">
                  Email me a weekly summary every Monday
                </Label>
                <p className="text-xs text-muted-foreground">
                  Collected, outstanding, overdue, and what&apos;s waiting in your follow-up queue.
                </p>
              </div>
            </div>
            <Button type="submit" disabled={isPending}>Save profile</Button>
          </form>
        </CardContent>
      </Card>

      {/* Organization */}
      {org && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Organization</CardTitle>
            <CardDescription>Your workspace settings</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveOrg} className="space-y-4">
              <div className="space-y-1.5">
                <Label>Business name</Label>
                <Input name="org_name" defaultValue={org.name} />
              </div>
              <div className="space-y-1.5">
                <Label>Business type</Label>
                <Input value={org.business_type} disabled className="capitalize" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="default_payment_link">Default payment link</Label>
                <Input
                  id="default_payment_link"
                  name="default_payment_link"
                  type="url"
                  defaultValue={parseOrgSettings(org.settings).default_payment_link ?? ''}
                  placeholder="https://pay.stripe.com/..."
                />
                <p className="text-xs text-muted-foreground">
                  Your Stripe, PayPal, or pay-page link. Add it here to finish that step of
                  your setup checklist; you can still set a different link on any individual invoice.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="min_days_between_contacts">Minimum days between emails to the same client</Label>
                <Input
                  id="min_days_between_contacts"
                  name="min_days_between_contacts"
                  type="number"
                  min={0}
                  max={14}
                  defaultValue={org.min_days_between_contacts}
                />
                <p className="text-xs text-muted-foreground">
                  Duebird holds a reminder if the client was emailed within this many days. Set to 0 to disable.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="business_address">Business mailing address</Label>
                <Textarea
                  id="business_address"
                  name="business_address"
                  rows={3}
                  defaultValue={org.business_address ?? ''}
                  placeholder="Acme LLC&#10;123 Main St, Suite 200&#10;Austin, TX 78701"
                />
                <p className="text-xs text-muted-foreground">
                  Required by anti-spam law on proposal nudges and ghosted-lead check-ins — those
                  can’t be sent until this is filled. It’s also added to invoice reminders.
                </p>
              </div>
              <Button type="submit" disabled={isPending}>Save organization</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Follow-up Rules */}
      {org && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Follow-Up Rules</CardTitle>
            <CardDescription>Configure when follow-ups are triggered automatically</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveFollowUpRules} className="space-y-6">
              {[
                { type: 'proposal', label: 'Proposal follow-ups' },
                { type: 'invoice', label: 'Invoice reminders' },
                { type: 'ghosted_lead', label: 'Ghosted lead check-ins' },
              ].map(({ type, label }) => {
                const rule = ruleFor(type)
                return (
                  <div key={type}>
                    <h4 className="text-sm font-medium mb-3">{label}</h4>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs">First follow-up (days)</Label>
                        <Input name={`${type}_days_until_followup`} type="number" min="1" max="30" defaultValue={rule?.days_until_followup ?? 3} />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Escalate to high (days)</Label>
                        <Input name={`${type}_days_until_escalate`} type="number" min="1" max="60" defaultValue={rule?.days_until_escalate ?? 7} />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Mark critical (days)</Label>
                        <Input name={`${type}_days_until_critical`} type="number" min="1" max="90" defaultValue={rule?.days_until_critical ?? 14} />
                      </div>
                    </div>
                  </div>
                )
              })}
              <Button type="submit" disabled={isPending}>Save rules</Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
