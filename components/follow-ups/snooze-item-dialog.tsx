'use client'

import { useState } from 'react'
import { Clock, RotateCcw } from 'lucide-react'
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
import { snoozeFollowUpAction, unsnoozeFollowUpAction } from '@/lib/actions/follow-ups'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { toast } from 'sonner'

// Item 15 presets: "3 days", "1 week", or a picked date. Mirrors the
// client-pause dialog, but snoozes a single follow-up item instead of a client.
type Preset = '3' | '7' | 'custom'

const PRESETS: { value: Preset; label: string }[] = [
  { value: '3', label: '3 days' },
  { value: '7', label: '1 week' },
  { value: 'custom', label: 'Pick a date' },
]

// Friendly label stored on the activity for the history disclosure.
const PRESET_LABEL: Record<Preset, string> = {
  '3': '3 days',
  '7': '1 week',
  custom: 'Custom date',
}

function tomorrowStr(): string {
  return new Date(Date.now() + 86_400_000).toISOString().split('T')[0]
}

/** Resolve the chosen preset/custom date to an absolute snooze-until ISO string. */
function resolveSnoozedUntil(preset: Preset, customDate: string): string | null {
  if (preset === 'custom') {
    if (!customDate) return null
    // Inclusive through the end of the chosen local day.
    const d = new Date(`${customDate}T23:59:59`)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  return new Date(Date.now() + Number(preset) * 86_400_000).toISOString()
}

export function SnoozeItemButton({ followUpId }: { followUpId: string }) {
  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState<Preset>('7')
  const [customDate, setCustomDate] = useState('')
  const { isPending, run } = useRunAction()

  const submit = () => {
    const snoozedUntil = resolveSnoozedUntil(preset, customDate)
    if (!snoozedUntil) {
      toast.error('Choose a date in the future')
      return
    }
    run(
      () => snoozeFollowUpAction(followUpId, snoozedUntil, PRESET_LABEL[preset]),
      () => {
        toast.success('Follow-up snoozed')
        setOpen(false)
      }
    )
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} title="Snooze this item">
        <Clock className="h-4 w-4 text-muted-foreground" />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Snooze this follow-up</DialogTitle>
            <DialogDescription>
              Push just this item off for a bit. It leaves the queue and comes back automatically on
              the date you pick — at a higher priority if it escalated while you were away. Other
              items for this client are unaffected.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Snooze for</Label>
              <div className="grid grid-cols-3 gap-2">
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
                <Label htmlFor="snooze-until">Bring back on</Label>
                <Input
                  id="snooze-until"
                  type="date"
                  min={tomorrowStr()}
                  value={customDate}
                  onChange={(e) => setCustomDate(e.target.value)}
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={isPending}>
              {isPending ? 'Snoozing...' : 'Snooze'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function UnsnoozeButton({ followUpId }: { followUpId: string }) {
  const { isPending, run } = useRunAction()

  const unsnooze = () =>
    run(() => unsnoozeFollowUpAction(followUpId), () => toast.success('Follow-up brought back'))

  return (
    <Button variant="outline" size="sm" onClick={unsnooze} disabled={isPending}>
      <RotateCcw className="mr-2 h-4 w-4" /> {isPending ? 'Bringing back...' : 'Bring back now'}
    </Button>
  )
}
