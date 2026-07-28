'use client'

import { useState } from 'react'
import { Sparkles, Copy, Send, RefreshCw, FileText } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import type { EmailTone, EmailContext, Priority } from '@/types/database'

type DraftSource = 'template' | 'ai'

interface AiEmailModalProps {
  open: boolean
  onClose: () => void
  context: EmailContext
  /** Advisory: days since this client was last emailed (contact-frequency). */
  heldDaysAgo?: number
  /** Priority of the underlying item — drives the relationship-aware warning. */
  priority?: Priority
  /** Good-payer info for the client, or null when not a good payer. */
  goodPayer?: { onTimeStreak: number } | null
}

export function AiEmailModal({ open, onClose, context, heldDaysAgo, priority, goodPayer }: AiEmailModalProps) {
  const [source, setSource] = useState<DraftSource>('template')
  const [tone, setTone] = useState<EmailTone>('professional')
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

  const generate = async (nextSource: DraftSource = source, nextTone: EmailTone = tone) => {
    setLoading(true)
    try {
      const res = await fetch('/api/ai/generate-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...context, tone: nextTone, source: nextSource }),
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
      onClose()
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

  const handleClose = () => {
    setGenerated(false)
    setSubject('')
    setBody('')
    setTemplateName(null)
    setHeldPanel(null)
    setCanSpamPanel(null)
    setToneWarnOpen(false)
    setToneChoice(null)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            Draft Email
          </DialogTitle>
          <DialogDescription>
            Draft a follow-up for {context.clientName} from your saved templates, or write one with AI
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <Label className="mb-1.5 block">Draft from</Label>
              <Select value={source} onValueChange={(v) => setSource(v as DraftSource)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="template">Saved template (instant)</SelectItem>
                  <SelectItem value="ai">Write with AI</SelectItem>
                </SelectContent>
              </Select>
            </div>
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
            <Button onClick={() => generate()} disabled={loading} variant={generated ? 'outline' : 'default'}>
              {loading ? (
                <><RefreshCw className="h-4 w-4 animate-spin mr-2" /> Drafting...</>
              ) : generated ? (
                <><RefreshCw className="h-4 w-4 mr-2" /> Redraft</>
              ) : source === 'template' ? (
                <><FileText className="h-4 w-4 mr-2" /> Draft</>
              ) : (
                <><Sparkles className="h-4 w-4 mr-2" /> Generate</>
              )}
            </Button>
          </div>

          {generated && (
            <div className="space-y-3">
              {templateName && (
                <p className="text-xs text-muted-foreground">
                  From template: <span className="font-medium text-foreground">{templateName}</span> — edit anything below before sending
                </p>
              )}
              <div className="space-y-1.5">
                <Label>Subject</Label>
                <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Body</Label>
                <Textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={12}
                  className="font-mono text-xs"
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
        </div>

        <DialogFooter className="gap-2">
          {generated && (
            <>
              <Button variant="outline" onClick={copyToClipboard}>
                <Copy className="h-4 w-4 mr-2" /> Copy
              </Button>
              {context.clientEmail && (
                <Button onClick={handleSend} disabled={sending}>
                  <Send className="h-4 w-4 mr-2" />
                  {sending ? 'Sending...' : heldPanel ? 'Send anyway' : 'Send email'}
                </Button>
              )}
            </>
          )}
          {!generated && (
            <Button variant="outline" onClick={handleClose}>Cancel</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
