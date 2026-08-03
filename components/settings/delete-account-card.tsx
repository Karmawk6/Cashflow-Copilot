'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { deleteAccount } from '@/lib/actions/account'
import { useRunAction } from '@/lib/hooks/use-run-action'

const CONFIRM_WORD = 'DELETE'

export function DeleteAccountCard({ hasTeammates }: { hasTeammates: boolean }) {
  const [open, setOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const { isPending, run } = useRunAction()

  // deleteAccount redirects to /login on success, so there's no success handler —
  // the dialog stays open until the redirect lands. useRunAction toasts on error
  // (e.g. the "remove teammates first" guard if one slipped in after page load).
  const handleDelete = () => run(() => deleteAccount())

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-4 w-4" />
          Delete account
        </CardTitle>
        <CardDescription>
          Permanently delete your account and this entire workspace — every client, proposal,
          invoice, and follow-up. This cannot be undone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {hasTeammates ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Remove your teammates in the Team section above before you can delete the workspace.
            </p>
            <Button variant="destructive" disabled>
              Delete account
            </Button>
          </div>
        ) : (
          <Button variant="destructive" onClick={() => setOpen(true)}>
            Delete account…
          </Button>
        )}
      </CardContent>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setConfirmText('')
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete your account and workspace?</DialogTitle>
            <DialogDescription>
              This permanently deletes your account and everything in this workspace — all clients,
              proposals, invoices, and follow-ups. This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="confirm-delete">
              Type <span className="font-semibold">{CONFIRM_WORD}</span> to confirm
            </Label>
            <Input
              id="confirm-delete"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
              placeholder={CONFIRM_WORD}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isPending || confirmText.trim() !== CONFIRM_WORD}
            >
              {isPending ? 'Deleting...' : 'Delete account'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
