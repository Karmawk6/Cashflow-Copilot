'use client'

import { useState } from 'react'
import { PauseCircle, PlayCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { pauseClientAction, resumeClientAction } from '@/lib/actions/clients'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { toast } from 'sonner'

type Preset = '3' | '7' | '14' | 'custom'

const PRESETS: { value: Preset; label: string }[] = [
  { value: '3', label: '3 days' },
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: 'custom', label: 'Custom date' },
]

function tomorrowStr(): string {
  return new Date(Date.now() + 86_400_000).toISOString().split('T')[0]
}

/** Resolve the chosen preset/custom date to an absolute pause-until ISO string. */
function resolvePausedUntil(preset: Preset, customDate: string): string | null {
  if (preset === 'custom') {
    if (!customDate) return null
    // Inclusive through the end of the chosen local day.
    const d = new Date(`${customDate}T23:59:59`)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  return new Date(Date.now() + Number(preset) * 86_400_000).toISOString()
}

export function PauseClientButton({
  clientId,
  clientName,
  compact = false,
}: {
  clientId: string
  clientName: string
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState<Preset>('7')
  const [customDate, setCustomDate] = useState('')
  const [reason, setReason] = useState('')
  const { isPending, run } = useRunAction()

  const submit = () => {
    const pausedUntil = resolvePausedUntil(preset, customDate)
    if (!pausedUntil) {
      toast.error('Choose a date in the future')
      return
    }
    run(() => pauseClientAction(clientId, pausedUntil, reason), () => {
      toast.success(`Follow-ups paused for ${clientName}`)
      setOpen(false)
      setReason('')
    })
  }

  return (
    <>
      {compact ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setOpen(true)}
          title="Client replied — pause"
        >
          <PauseCircle className="h-4 w-4 text-muted-foreground" />
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <PauseCircle className="mr-2 h-4 w-4" /> Client replied — pause
        </Button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pause follow-ups for {clientName}</DialogTitle>
            <DialogDescription>
              They replied outside Duebird? Pause reminders so we don&apos;t chase a client who&apos;s
              already responded. Queued items reappear automatically when the pause ends.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Pause for</Label>
              <div className="grid grid-cols-4 gap-2">
                {PRESETS.map((p) => (
                  <Button
                    key={p.value}
                    type="button"
                    variant={preset === p.value ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setPreset(p.value)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            {preset === 'custom' && (
              <div className="space-y-1.5">
                <Label htmlFor="pause-until">Resume on</Label>
                <Input
                  id="pause-until"
                  type="date"
                  min={tomorrowStr()}
                  value={customDate}
                  onChange={(e) => setCustomDate(e.target.value)}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="pause-reason">Reason (optional)</Label>
              <Input
                id="pause-reason"
                placeholder="e.g. Client emailed, paying next week"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={isPending}>
              {isPending ? 'Pausing...' : 'Pause follow-ups'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function ResumeClientButton({
  clientId,
  clientName,
  compact = false,
}: {
  clientId: string
  clientName: string
  compact?: boolean
}) {
  const { isPending, run } = useRunAction()

  const resume = () =>
    run(() => resumeClientAction(clientId), () => toast.success(`Follow-ups resumed for ${clientName}`))

  if (compact) {
    return (
      <Button variant="ghost" size="sm" onClick={resume} disabled={isPending} title="Resume follow-ups">
        <PlayCircle className="h-4 w-4 text-success" />
      </Button>
    )
  }
  return (
    <Button variant="outline" size="sm" onClick={resume} disabled={isPending}>
      <PlayCircle className="mr-2 h-4 w-4" /> {isPending ? 'Resuming...' : 'Resume follow-ups'}
    </Button>
  )
}
