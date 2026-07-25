'use client'

import { useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { RefreshCw, Unplug, AlertTriangle, Building2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { disconnectQuickbooksAction, syncQuickbooksNowAction } from '@/lib/actions/quickbooks'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { toast } from 'sonner'

interface QuickbooksConnectionCardProps {
  configured: boolean
  connection: { realm_id: string; status: 'active' | 'error'; last_synced_at: string | null } | null
}

const callbackMessages: Record<string, { kind: 'success' | 'error'; text: string }> = {
  connected: { kind: 'success', text: 'QuickBooks connected — invoices will sync in read-only' },
  cancelled: { kind: 'error', text: 'QuickBooks connection was cancelled' },
  error: { kind: 'error', text: 'Could not connect QuickBooks — please try again' },
  not_configured: { kind: 'error', text: 'QuickBooks OAuth is not configured on this server yet' },
}

export function QuickbooksConnectionCard({ configured, connection }: QuickbooksConnectionCardProps) {
  const { isPending, run } = useRunAction()
  const router = useRouter()
  const searchParams = useSearchParams()

  useEffect(() => {
    const outcome = searchParams.get('quickbooks')
    if (!outcome) return
    const message = callbackMessages[outcome]
    if (message) {
      if (message.kind === 'success') toast.success(message.text)
      else toast.error(message.text)
    }
    router.replace('/settings', { scroll: false })
  }, [searchParams, router])

  const syncNow = () =>
    run(() => syncQuickbooksNowAction(), () => toast.success('QuickBooks sync complete'))
  const disconnect = () =>
    run(() => disconnectQuickbooksAction(), () => toast.success('QuickBooks disconnected — imported invoices are kept'))

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Building2 className="h-4 w-4" />
          QuickBooks Online
        </CardTitle>
        <CardDescription>
          Import invoices one-way from QuickBooks so you never retype. Amounts,
          statuses and due dates are read-only in Duebird — edit them in QuickBooks
          and they sync down. Duebird never writes back.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {connection ? (
          <div className="flex items-center justify-between rounded-md border px-3 py-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2 w-2 rounded-full ${connection.status === 'active' ? 'bg-success' : 'bg-destructive'}`}
              />
              <div>
                <p className="text-sm font-medium">Company {connection.realm_id}</p>
                <p className="text-xs text-muted-foreground">
                  {connection.status === 'error'
                    ? 'Connection expired — reconnect below'
                    : connection.last_synced_at
                      ? `Last synced ${new Date(connection.last_synced_at).toLocaleString()}`
                      : 'Connected — not synced yet'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {connection.status === 'error' ? (
                <Button size="sm" asChild>
                  <a href="/api/quickbooks/connect">Reconnect</a>
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={syncNow} disabled={isPending}>
                  <RefreshCw className={`mr-1 h-3.5 w-3.5 ${isPending ? 'animate-spin' : ''}`} />
                  {isPending ? 'Syncing…' : 'Sync now'}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={disconnect}
                disabled={isPending}
                className="text-muted-foreground hover:text-destructive"
              >
                <Unplug className="mr-1 h-3.5 w-3.5" />
                Disconnect
              </Button>
            </div>
          </div>
        ) : configured ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              Connect your QuickBooks company to import its invoices.
            </p>
            <Button asChild>
              <a href="/api/quickbooks/connect">
                <Building2 className="mr-2 h-4 w-4" />
                Connect QuickBooks
              </a>
            </Button>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-md bg-warning/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <p className="text-muted-foreground">
              QuickBooks OAuth isn&apos;t configured yet — the server needs{' '}
              <Badge variant="outline" className="font-mono text-[11px]">QUICKBOOKS_CLIENT_ID</Badge> and{' '}
              <Badge variant="outline" className="font-mono text-[11px]">QUICKBOOKS_CLIENT_SECRET</Badge>.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
