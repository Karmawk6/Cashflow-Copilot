'use client'

import { useActionState, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Trash2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { FormError } from '@/components/shared/form-error'
import { EmptyState } from '@/components/shared/empty-state'
import { addApprovedEmailAction, revokeApprovedEmailAction } from '@/lib/actions/admin'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { formatDate } from '@/lib/utils'

export interface AllowlistEntry {
  email: string
  note: string | null
  added_by_email: string | null
  created_at: string
}

export function AllowlistManager({ entries }: { entries: AllowlistEntry[] }) {
  const [state, formAction, pending] = useActionState(addApprovedEmailAction, undefined)
  const formRef = useRef<HTMLFormElement>(null)
  const [query, setQuery] = useState('')

  // Clear the form and confirm on a successful add (revalidatePath refreshes
  // the list itself).
  useEffect(() => {
    if (state?.success) {
      toast.success('Email approved')
      formRef.current?.reset()
    }
  }, [state])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries
    return entries.filter(
      (e) => e.email.includes(q) || (e.note?.toLowerCase().includes(q) ?? false)
    )
  }, [entries, query])

  return (
    <div className="space-y-6">
      {/* Add email */}
      <form ref={formRef} action={formAction} className="rounded-xl border bg-card p-4">
        <FormError message={state?.error} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="email">Approve an email</Label>
            <Input id="email" name="email" type="email" required placeholder="client@company.com" />
          </div>
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="note">Note (optional)</Label>
            <Input id="note" name="note" placeholder="e.g. Paid invoice #1042" />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? 'Adding…' : 'Add to allowlist'}
          </Button>
        </div>
      </form>

      {/* Search + list */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            {entries.length} approved {entries.length === 1 ? 'email' : 'emails'}
          </h2>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search emails…"
            className="max-w-xs"
          />
        </div>

        {entries.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No approved emails yet"
            description="Add an email above to let that address sign up for Duebird."
          />
        ) : filtered.length === 0 ? (
          <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            No emails match “{query}”.
          </p>
        ) : (
          <div className="rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead>Added by</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((entry) => (
                  <TableRow key={entry.email}>
                    <TableCell className="font-medium">{entry.email}</TableCell>
                    <TableCell className="text-muted-foreground">{entry.note ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{entry.added_by_email ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">{formatDate(entry.created_at)}</TableCell>
                    <TableCell>
                      <RevokeButton email={entry.email} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  )
}

function RevokeButton({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const { isPending, run } = useRunAction()

  const revoke = () =>
    run(() => revokeApprovedEmailAction(email), () => {
      toast.success(`Revoked ${email}`)
      setOpen(false)
    })

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} title={`Revoke ${email}`}>
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke access for {email}?</DialogTitle>
            <DialogDescription>
              This removes the email from the signup allowlist. If they haven’t created an account
              yet, they will no longer be able to sign up. The action is recorded in the audit trail.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={revoke} disabled={isPending}>
              {isPending ? 'Revoking…' : 'Revoke access'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
