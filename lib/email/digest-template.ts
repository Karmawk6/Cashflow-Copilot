import type { WeeklyDigest } from '@/lib/follow-up-engine/digest'
import { formatCurrency } from '@/lib/utils'

interface RenderDigestParams {
  orgName: string
  digest: WeeklyDigest
  appUrl: string
}

function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`
}

/**
 * Plain, text-forward Monday summary — same house style as the invite and lead
 * emails (no HTML builder; sendEmail turns \n into <br> for the HTML part).
 * This is an account/relationship email to the workspace's own members, so it
 * carries no CAN-SPAM footer — the in-app Settings toggle is its opt-out.
 */
export function renderDigestEmail({ orgName, digest, appUrl }: RenderDigestParams): { subject: string; body: string } {
  const subject = `Your Duebird week: ${formatCurrency(digest.collectedSum)} collected, ${formatCurrency(digest.overdueTotal)} overdue`

  const lines: string[] = [
    `Hi there,`,
    ``,
    `Here's how ${orgName} is doing this week.`,
    ``,
    `Collected (last 7 days): ${formatCurrency(digest.collectedSum)} across ${plural(digest.collectedCount, 'invoice')}`,
    `Outstanding right now: ${formatCurrency(digest.outstandingTotal)}`,
    `Overdue right now: ${formatCurrency(digest.overdueTotal)}`,
    ``,
    `Follow-ups last week: ${digest.followUpsCompleted} handled, ${digest.followUpsSkipped} skipped`,
    `Today's follow-up queue: ${plural(digest.todaysQueueCount, 'item')}`,
    `${appUrl}/follow-ups`,
    ``,
  ]

  if (digest.staleQueueItems.length > 0) {
    lines.push(`Sitting in your queue for more than 7 days:`)
    for (const name of digest.staleQueueItems) lines.push(`  - ${name}`)
    if (digest.staleOverflow > 0) lines.push(`  …and ${plural(digest.staleOverflow, 'more', 'more')}`)
    lines.push(``)
  } else {
    lines.push(`Nothing has been stuck in your queue for more than a week — nice.`)
    lines.push(``)
  }

  lines.push(
    `See everything on your dashboard: ${appUrl}/dashboard`,
    ``,
    `—`,
    `You're getting this weekly summary because it's turned on for your account.`,
    `Turn it off anytime in Settings: ${appUrl}/settings`
  )

  return { subject, body: lines.join('\n') }
}
