'use client'

import { useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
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
import { setDoNotChaseAction } from '@/lib/actions/clients'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { toast } from 'sonner'

/** Toggle automated chasing for one client. Enabling opens a confirmation that
 *  spells out exactly what stops; disabling confirms the resume. */
export function DoNotChaseControl({
  clientId,
  clientName,
  enabled,
  note,
}: {
  clientId: string
  clientName: string
  enabled: boolean
  note?: string | null
}) {
  const [open, setOpen] = useState(false)
  const [noteInput, setNoteInput] = useState(note ?? '')
  const { isPending, run } = useRunAction()

  const enable = () =>
    run(() => setDoNotChaseAction(clientId, true, noteInput), () => {
      toast.success(`Automated follow-ups stopped for ${clientName}`)
      setOpen(false)
    })

  const disable = () =>
    run(() => setDoNotChaseAction(clientId, false), () => {
      toast.success(`Automated follow-ups resumed for ${clientName}`)
      setOpen(false)
    })

  if (enabled) {
    return (
      <>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <Bell className="mr-2 h-4 w-4" /> Resume follow-ups
        </Button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Resume automated follow-ups for {clientName}?</DialogTitle>
              <DialogDescription>
                Duebird will start queueing reminders for this client again on the next daily run.
                Anything previously cancelled stays cancelled.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
                Cancel
              </Button>
              <Button onClick={disable} disabled={isPending}>
                {isPending ? 'Resuming…' : 'Resume follow-ups'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    )
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <BellOff className="mr-2 h-4 w-4" /> Do not chase
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop chasing {clientName}?</DialogTitle>
            <DialogDescription>
              Turning this on stops <strong>all automated follow-ups</strong> for this client — no
              invoice reminders, proposal follow-ups, or pre-due payment heads-ups will be queued,
              and anything already queued is cancelled now. Recurring invoices still generate
              (billing continues) and you can still email this client manually.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="dnc-note">Reason (optional)</Label>
            <Input
              id="dnc-note"
              placeholder="e.g. Hardship — payment plan agreed offline"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={enable} disabled={isPending}>
              {isPending ? 'Saving…' : 'Stop automated follow-ups'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
