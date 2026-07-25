'use client'

import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { resolveCustomerLinkAction } from '@/lib/actions/quickbooks'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { toast } from 'sonner'

interface PendingLink {
  id: string
  qbo_display_name: string | null
  qbo_email: string | null
}
interface ClientOption {
  id: string
  company_name: string
}

export function QuickbooksReview({ pending, clients }: { pending: PendingLink[]; clients: ClientOption[] }) {
  if (pending.length === 0) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Review QuickBooks customers</CardTitle>
        <CardDescription>
          These QuickBooks customers didn&apos;t match an existing client. Link each to a
          client — or create one — to import their invoices. Nothing is created automatically.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {pending.map((link) => (
          <PendingRow key={link.id} link={link} clients={clients} />
        ))}
      </CardContent>
    </Card>
  )
}

function PendingRow({ link, clients }: { link: PendingLink; clients: ClientOption[] }) {
  const { isPending, run } = useRunAction()
  const [selected, setSelected] = useState('')

  const linkExisting = () => {
    if (!selected) {
      toast.error('Choose a client first')
      return
    }
    run(
      () => resolveCustomerLinkAction(link.id, { existingClientId: selected }),
      () => toast.success('Customer linked — invoices importing')
    )
  }

  const createNew = () =>
    run(
      () =>
        resolveCustomerLinkAction(link.id, {
          newClient: {
            company_name: link.qbo_display_name || 'QuickBooks customer',
            email: link.qbo_email ?? undefined,
          },
        }),
      () => toast.success('Client created — invoices importing')
    )

  return (
    <div className="rounded-md border p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{link.qbo_display_name || 'Unnamed customer'}</p>
          {link.qbo_email && <p className="text-xs text-muted-foreground">{link.qbo_email}</p>}
        </div>
        <Badge variant="outline">Needs review</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={selected} onValueChange={setSelected}>
          <SelectTrigger className="h-9 w-56">
            <SelectValue placeholder="Link to existing client" />
          </SelectTrigger>
          <SelectContent>
            {clients.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.company_name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" onClick={linkExisting} disabled={isPending}>
          Link
        </Button>
        <Button size="sm" variant="outline" onClick={createNew} disabled={isPending}>
          <UserPlus className="mr-1 h-3.5 w-3.5" />
          Create new client
        </Button>
      </div>
    </div>
  )
}
