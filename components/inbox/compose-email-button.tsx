'use client'

import { useState } from 'react'
import { PenLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ComposeEmailDialog, type ComposeClient } from '@/components/inbox/compose-email-dialog'

/**
 * The Inbox's "Draft email" entry point: a button that opens the compose wizard
 * (pick client → reason → template/write/AI → send). Clients are passed in from
 * the server page so the picker needs no client-side fetch.
 */
export function ComposeEmailButton({ clients }: { clients: ComposeClient[] }) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PenLine className="h-4 w-4 mr-2" />
        Draft email
      </Button>
      <ComposeEmailDialog open={open} onOpenChange={setOpen} clients={clients} />
    </>
  )
}
