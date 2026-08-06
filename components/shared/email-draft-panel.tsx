'use client'

import { useState } from 'react'
import { Sparkles, Copy, Send, RefreshCw, FileText, PenLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import type { EmailTone, EmailContext, Priority } from '@/types/database'

export type DraftSource = 'template' | 'blank' | 'ai'

const SOURCE_LABELS: Record<DraftSource, string> = {
  template: 'Saved template (instant)',
  blank: 'Write it myself',
  ai: 'Write with AI',
}
// Options always render in this order regardless of how `allowedSources` is passed.
const SOURCE_ORDER: DraftSource[] = ['template', 'blank', 'ai']

interface EmailDraftPanelProps {
  context: EmailContext
  /** Which drafting methods to offer. Order is normalized by SOURCE_ORDER. */
  allowedSources?: DraftSource[]
  /** Method selected on first render; defaults to the first allowed source. */
  defaultSource?: DraftSource
  /** Advisory: days since this client was last emailed (contact-frequency). */
  heldDaysAgo?: number
  /** Priority of the underlying item — drives the relationship-aware warning. */
  priority?: Priority
  /** Good-payer info for the client, or null when not a good payer. */
  goodPayer?: { onTimeStreak: number } | null
  /** Called after a successful send so the wrapper (modal/dialog) can close. */
  onSent?: () => void
  /** Secondary action shown before anything is drafted (e.g. Cancel or Back). */
  onCancel?: () => void
  cancelLabel?: string
}

/**
 * The draft-and-send surface: pick a method (saved template / write it yourself /
 * AI), edit the subject + body, clear the CAN-SPAM, contact-frequency and
 * relationship-aware tone guardrails, then send. Owns all drafting state so it can
 * be dropped into both the follow-up modal (AiEmailModal) and the Inbox compose
 * flow. Meant to live inside a Radix Dialog, which unmounts it on close — so state
 * resets naturally each time it reopens (no manual reset needed).
 */
export function EmailDraftPanel({
  context,
  allowedSources = ['template', 'blank', 'ai'],
  defaultSource,
  heldDaysAgo,
  priority,
  goodPayer,
  onSent,
  onCancel,
  cancelLabel = 'Cancel',
}: EmailDraftPanelProps) {
  const sources = SOURCE_ORDER.filter((s) => allowedSources.includes(s))
  const [source, setSource] = useState<DraftSource>(defaultSource ?? sources[0] ?? 'ai')
  const [tone, setTone] = useState<EmailTone>('professional')
  const [instruction, setInstruction] = useState(context.instruction ?? '')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [templateName, setTemplateName] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [generated, setGenerated] = useState(false)
  const [sending, setSending] = useState(false)
  const [heldPanel, setHeldPanel] = useState<{ daysSince: number } | null>(null)
  const [canSpamPanel, setCanSpamPanel] = useState<{ kind: 'address' | 'optedOut'; message: string } | null>(null)
  const [toneWarnOpen, setToneWarnOpen] = useState(false)
  const [toneChoice, setToneChoice] = useState<string | null>(null)

  // Relationship-aware tone warning: a firm/high/critical email to a client who
  // reliably pays on time. Non-blocking — the send always remains available.
  const shouldWarnTone =
    !!goodPayer && goodPayer.onTimeStreak >= 3 && (tone === 'firm' || priority === 'high' || priority === 'critical')

  const resetDraft = () => {
    setGenerated(false)
    setSubject('')
    setBody('')
    setTemplateName(null)
    setHeldPanel(null)
    setCanSpamPanel(null)
  }

  const onSourceChange = (v: DraftSource) => {
    setSource(v)
    resetDraft()
  }

  const generate = async (nextSource: DraftSource = source, nextTone: EmailTone = tone) => {
    // "Write it myself" needs no round-trip — just reveal empty editable fields.
    if (nextSource === 'blank') {
      setSubject('')
      setBody('')
      setTemplateName(null)
      setGenerated(true)
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/ai/generate-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...context, instruction, tone: nextTone, source: nextSource }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Generation failed')
      setSubject(data.subject)
      setBody(data.body)
      setTemplateName(data.source === 'template' ? (data.templateName ?? 'Template') : null)
      setGenerated(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to draft the email')
    } finally {
      setLoading(false)
    }
  }

  const copyToClipboard = () => {
    navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`)
    toast.success('Copied to clipboard')
  }

  const sendEmail = async (override = false, choice: string | null = toneChoice) => {
    if (!context.clientEmail) {
      toast.error('No email address for this client')
      return
    }
    setSending(true)
    setCanSpamPanel(null)
    try {
      const toneWarning = choice
        ? { fired: true, choice, streak: goodPayer?.onTimeStreak ?? 0 }
        : undefined
      const res = await fetch('/api/emails/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: context.clientEmail,
          subject,
          body,
          context,
          override,
          toneWarning,
        }),
      })
      const data = await res.json().catch(() => ({}))

      // Contact-frequency guardrail: the client was emailed too recently. Show
      // the hold inline with a "Send anyway" override rather than erroring out.
      if (res.status === 409 && data.held) {
        setHeldPanel({ daysSince: data.daysSince ?? 0 })
        return
      }
      // CAN-SPAM gates: missing business address, or the contact opted out of
      // marketing. Explain inline rather than as a dismissable toast.
      if (res.status === 409 && (data.needsBusinessAddress || data.optedOut)) {
        setCanSpamPanel({
          kind: data.needsBusinessAddress ? 'address' : 'optedOut',
          message: data.error || 'This email can’t be sent.',
        })
        return
      }
      if (!res.ok) throw new Error(data.error || 'Send failed')

      // Be honest about what actually happened — a demo "send" is not a send.
      if (data.demo) {
        toast.warning(
          'Email sending is not set up yet, so nothing was delivered. The draft was recorded — finish email setup to send for real.',
          { duration: 8000 }
        )
      } else if (data.via === 'gmail') {
        toast.success(`Sent to ${context.clientEmail} from your Gmail`)
      } else {
        toast.success(`Sent to ${context.clientEmail}`)
      }
      onSent?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send email')
    } finally {
      setSending(false)
    }
  }

  // Send button: interpose the tone warning once, before actually sending.
  const handleSend = () => {
    if (shouldWarnTone && toneChoice === null) {
      setToneWarnOpen(true)
      return
    }
    sendEmail(!!heldPanel)
  }

  const switchToFriendly = () => {
    setTone('friendly')
    setToneChoice('switched_to_friendly')
    setToneWarnOpen(false)
    // Regenerate immediately with the softer tone for review before sending.
    generate(source, 'friendly')
  }

  const sendAsIs = () => {
    setToneChoice('send_as_is')
    setToneWarnOpen(false)
    sendEmail(!!heldPanel, 'send_as_is')
  }

  // The primary action button reruns for AI/template; for "write it myself" it
  // just opens the blank editor once (nothing to redraft afterward).
  const showActionButton = !(source === 'blank' && generated)

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Label className="mb-1.5 block">Draft from</Label>
          <Select value={source} onValueChange={(v) => onSourceChange(v as DraftSource)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sources.map((s) => (
                <SelectItem key={s} value={s}>
                  {SOURCE_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {source !== 'blank' && (
          <div className="flex-1">
            <Label className="mb-1.5 block">Tone</Label>
            <Select value={tone} onValueChange={(v) => setTone(v as EmailTone)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="friendly">Friendly</SelectItem>
                <SelectItem value="professional">Professional</SelectItem>
                <SelectItem value="firm">Firm</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        {showActionButton && (
          <Button onClick={() => generate()} disabled={loading} variant={generated ? 'outline' : 'default'}>
            {loading ? (
              <><RefreshCw className="h-4 w-4 animate-spin mr-2" /> Drafting...</>
            ) : generated ? (
              <><RefreshCw className="h-4 w-4 mr-2" /> Redraft</>
            ) : source === 'template' ? (
              <><FileText className="h-4 w-4 mr-2" /> Draft</>
            ) : source === 'ai' ? (
              <><Sparkles className="h-4 w-4 mr-2" /> Generate</>
            ) : (
              <><PenLine className="h-4 w-4 mr-2" /> Start writing</>
            )}
          </Button>
        )}
      </div>

      {source === 'ai' && (
        <div className="space-y-1.5">
          <Label>What should it say? <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
            placeholder="Steer the AI — e.g. thank them for the quick payment and ask about the next project."
          />
        </div>
      )}

      {generated && (
        <div className="space-y-3">
          {templateName && (
            <p className="text-xs text-muted-foreground">
              From template: <span className="font-medium text-foreground">{templateName}</span> — edit anything below before sending
            </p>
          )}
          <div className="space-y-1.5">
            <Label>Subject</Label>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject line" />
          </div>
          <div className="space-y-1.5">
            <Label>Body</Label>
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={12}
              className="font-mono text-xs"
              placeholder="Write your message…"
            />
          </div>
        </div>
      )}

      {toneWarnOpen && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 px-4 py-3 text-sm space-y-2">
          <p className="text-foreground">
            {context.clientName} has paid their last {goodPayer?.onTimeStreak} invoices on time. Consider a softer tone.
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={switchToFriendly} disabled={loading}>
              Switch to friendly draft
            </Button>
            <Button size="sm" variant="outline" onClick={sendAsIs} disabled={sending}>
              Send as is
            </Button>
          </div>
        </div>
      )}

      {canSpamPanel && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm">
          <p className="font-medium text-foreground">
            {canSpamPanel.kind === 'address' ? 'Business address required' : 'Contact unsubscribed'}
          </p>
          <p className="text-muted-foreground mt-0.5">{canSpamPanel.message}</p>
          {canSpamPanel.kind === 'address' && (
            <a href="/settings" className="mt-1 inline-block font-medium text-primary hover:underline">
              Add it in Settings →
            </a>
          )}
        </div>
      )}

      {heldPanel ? (
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <p className="font-medium text-foreground">
            Held — {context.clientName} was contacted {heldPanel.daysSince} day{heldPanel.daysSince === 1 ? '' : 's'} ago
          </p>
          <p className="text-muted-foreground mt-0.5">
            Sending again so soon may be too much. Use “Send anyway” if you’re sure.
          </p>
        </div>
      ) : (
        heldDaysAgo != null && (
          <p className="text-xs text-warning">
            Heads up: this client was contacted {heldDaysAgo} day{heldDaysAgo === 1 ? '' : 's'} ago.
          </p>
        )
      )}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        {!generated && onCancel && (
          <Button variant="outline" onClick={onCancel}>
            {cancelLabel}
          </Button>
        )}
        {generated && (
          <>
            <Button variant="outline" onClick={copyToClipboard}>
              <Copy className="h-4 w-4 mr-2" /> Copy
            </Button>
            {context.clientEmail && (
              <Button onClick={handleSend} disabled={sending || !subject.trim() || !body.trim()}>
                <Send className="h-4 w-4 mr-2" />
                {sending ? 'Sending...' : heldPanel ? 'Send anyway' : 'Send email'}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
