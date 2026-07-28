import { notFound } from 'next/navigation'
import { isPlatformAdmin } from '@/lib/auth/admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { formatDate } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AllowlistManager, type AllowlistEntry } from '@/components/admin/allowlist-manager'
import type { ApprovedEmail, ApprovedEmailAudit } from '@/types/database'

export const metadata = { title: 'Admin — Allowlist' }

export default async function AdminPage() {
  // Server-side founder gate — not just a hidden nav link.
  if (!(await isPlatformAdmin())) notFound()

  const admin = createAdminClient()
  const [{ data: emails }, { data: audit }] = await Promise.all([
    admin
      .from('approved_emails')
      .select('email, note, added_by, created_at')
      .order('created_at', { ascending: false }),
    admin
      .from('approved_email_audit')
      .select('id, actor_id, actor_email, action, target_email, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
  ])

  // Resolve added_by user ids → emails for display.
  const addedByIds = [...new Set((emails ?? []).map((e) => e.added_by).filter(Boolean) as string[])]
  const idToEmail = new Map<string, string>()
  if (addedByIds.length > 0) {
    const { data: profiles } = await admin
      .from('profiles')
      .select('id, email')
      .in('id', addedByIds)
    for (const p of profiles ?? []) idToEmail.set(p.id, p.email)
  }

  const entries: AllowlistEntry[] = (emails as Pick<ApprovedEmail, 'email' | 'note' | 'added_by' | 'created_at'>[] ?? []).map(
    (e) => ({
      email: e.email,
      note: e.note,
      created_at: e.created_at,
      added_by_email: e.added_by ? idToEmail.get(e.added_by) ?? null : null,
    })
  )

  const auditRows = (audit as ApprovedEmailAudit[]) ?? []

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Signup allowlist</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Duebird is invite-only. Only emails on this list (or with a pending teammate invitation) can
          sign up. This is the single source of truth the signup form checks.
        </p>
      </div>

      <AllowlistManager entries={entries} />

      {/* Audit trail */}
      <div className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">Audit trail</h2>
        {auditRows.length === 0 ? (
          <p className="rounded-xl border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            No allowlist changes recorded yet.
          </p>
        ) : (
          <div className="rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditRows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <Badge variant={row.action === 'revoked' ? 'destructive' : 'success'}>
                        {row.action === 'revoked' ? 'Revoked' : 'Added'}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-medium">{row.target_email}</TableCell>
                    <TableCell className="text-muted-foreground">{row.actor_email ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">{formatDate(row.created_at)}</TableCell>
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
