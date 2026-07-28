import { NextResponse } from 'next/server'
import { createClient, getOrganization, getUser } from '@/lib/supabase/server'
import { jsonError, rateLimited } from '@/lib/api/http'
import { sendEmail } from '@/lib/email/send'
import { buildEmailFooter, isCommercialEmail } from '@/lib/email/can-spam'
import { sendViaGmail } from '@/lib/gmail/send'
import { logActivity } from '@/lib/actions/activities'
import { rateLimit } from '@/lib/rate-limit'
import { heldDaysInfo } from '@/lib/follow-up-engine/contact-frequency'
import type { GmailConnection, Json } from '@/types/database'

// A follow-up email is short; anything bigger is abuse or a bug.
const MAX_SUBJECT = 300
const MAX_BODY = 10_000
// Durable org-wide ceiling (counted from the activities log, so it survives
// serverless cold starts): more than this per hour is not humans following up.
const ORG_SENDS_PER_HOUR = 30

export async function POST(request: Request) {
  const supabase = await createClient()
  const user = await getUser()
  if (!user) return jsonError('Unauthorized', 401)

  // Burst throttle per user (in-memory, first line of defense)
  const limited = rateLimit(`send:${user.id}`, 15, 60_000)
  if (!limited.ok) {
    return rateLimited('Sending too fast — wait a moment and try again', limited.retryAfterSeconds)
  }

  try {
    const body = await request.json()
    const { to, subject, body: emailBody, context, override, toneWarning } = body

    if (!to || !subject || !emailBody) {
      return jsonError('Missing required fields', 400)
    }
    if (typeof to !== 'string' || typeof subject !== 'string' || typeof emailBody !== 'string') {
      return jsonError('Invalid field types', 400)
    }
    if (subject.length > MAX_SUBJECT || emailBody.length > MAX_BODY) {
      return jsonError('Subject or body is too long', 413)
    }

    const org = await getOrganization()
    if (!org) return jsonError('No organization', 403)

    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count: recentSends } = await supabase
      .from('activities')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', org.id)
      .eq('type', 'email_sent')
      .gte('created_at', hourAgo)

    if ((recentSends ?? 0) >= ORG_SENDS_PER_HOUR) {
      return jsonError(`Your workspace hit its hourly sending limit (${ORG_SENDS_PER_HOUR}/hour). This protects your sender reputation — try again shortly.`, 429)
    }

    // Only allow sending to a client of the caller's org — otherwise any
    // account can use our verified sending domain as an open relay.
    const { data: recipient } = await supabase
      .from('clients')
      .select('id, company_name, last_contact_date, marketing_opted_out, unsubscribe_token')
      .eq('organization_id', org.id)
      .eq('email', to)
      .limit(1)
      .maybeSingle()

    if (!recipient) {
      return jsonError('Recipient must be the email address of one of your clients', 403)
    }

    // CAN-SPAM gate for commercial email (proposal nudges, ghost check-ins).
    // Transactional invoice reminders are never blocked here. This trusts the
    // sender's declared type — it's a compliance aid, not a security control.
    const commercial = isCommercialEmail(context?.type)
    if (commercial) {
      if (!org.business_address?.trim()) {
        return NextResponse.json(
          {
            error:
              'Add your business mailing address in Settings before sending proposal nudges or check-ins — it’s required on this kind of email by anti-spam law.',
            needsBusinessAddress: true,
          },
          { status: 409 }
        )
      }
      if (recipient.marketing_opted_out) {
        return NextResponse.json(
          {
            error: `${recipient.company_name} opted out of marketing emails. You can still send them invoice reminders.`,
            optedOut: true,
          },
          { status: 409 }
        )
      }
    }

    // Contact-frequency guardrail (authoritative check — the queue badge is just
    // advisory). Hold the send if this client was emailed within the workspace's
    // minimum window, unless the user explicitly chose "Send anyway".
    const held = heldDaysInfo(recipient.last_contact_date, org.min_days_between_contacts)
    if (held?.held && override !== true) {
      return NextResponse.json(
        {
          error: `Held — ${recipient.company_name} was contacted ${held.daysSince} day${held.daysSince === 1 ? '' : 's'} ago`,
          held: true,
          daysSince: held.daysSince,
        },
        { status: 409 }
      )
    }
    const overrodeHold = Boolean(held?.held && override === true)

    // Prefer the sender's own Gmail when connected — better deliverability and
    // replies land in their real inbox. Fall back to the platform sender.
    const { data: gmailConnection } = await supabase
      .from('gmail_connections')
      .select('*')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle()

    // Append the CAN-SPAM footer server-side (both send paths, plain text) so it
    // can't be stripped and the unsubscribe token is never client-authored. The
    // mailing address is added to every email when set; the unsubscribe link
    // only to commercial email.
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://duebird.io'
    const outboundBody =
      emailBody +
      buildEmailFooter({
        businessAddress: org.business_address,
        unsubscribeUrl: commercial
          ? `${appUrl}/api/unsubscribe?token=${recipient.unsubscribe_token}`
          : undefined,
      })

    let result: { success: boolean; demo?: boolean; messageId?: string; via?: string }
    if (gmailConnection) {
      try {
        result = await sendViaGmail(supabase, gmailConnection as GmailConnection, {
          to,
          subject,
          body: outboundBody,
        })
      } catch (gmailError) {
        console.error('Gmail send failed, falling back to platform sender:', gmailError)
        result = await sendEmail({ to, subject, body: outboundBody, replyTo: user.email })
      }
    } else {
      result = await sendEmail({ to, subject, body: outboundBody, replyTo: user.email })
    }

    const metadata: Record<string, Json> = {
      to,
      subject,
      demo: result.demo ?? false,
      via: result.via ?? 'platform',
    }
    if (overrodeHold) metadata.contact_frequency_override = true
    // Relationship-aware tone warning (item 8): record that it fired and what
    // the sender chose. Loosely validated — it's advisory audit data.
    if (toneWarning && typeof toneWarning === 'object') {
      metadata.tone_warning_fired = true
      if (typeof toneWarning.choice === 'string') metadata.tone_warning_choice = toneWarning.choice
      if (typeof toneWarning.streak === 'number') metadata.tone_warning_streak = toneWarning.streak
    }

    await logActivity({
      orgId: org.id,
      type: 'email_sent',
      entityType: context?.invoiceId ? 'invoice' : context?.proposalId ? 'proposal' : 'client',
      entityId: context?.invoiceId ?? context?.proposalId ?? context?.clientId,
      description: `Email sent to ${to}: "${subject}"${result.via === 'gmail' ? ' via Gmail' : ''}`,
      metadata,
    })

    const sentAt = new Date().toISOString()

    // Stamp the client's most-recent contact so the contact-frequency
    // guardrail (and ghosted detection) reflect real sends, not just seeds.
    await supabase
      .from('clients')
      .update({ last_contact_date: sentAt })
      .eq('id', recipient.id)
      .eq('organization_id', org.id)

    if (context?.invoiceId) {
      await supabase
        .from('invoices')
        .update({ last_reminder_date: sentAt })
        .eq('id', context.invoiceId)
        .eq('organization_id', org.id)
    }

    if (context?.proposalId) {
      await supabase
        .from('proposals')
        .update({ last_follow_up_date: sentAt })
        .eq('id', context.proposalId)
        .eq('organization_id', org.id)
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('Email send error:', error)
    return jsonError('Failed to send email', 500)
  }
}
