'use client'

import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AiEmailModal } from './ai-email-modal'
import type { EmailContext, Priority } from '@/types/database'

// priority + goodPayer drive the relationship-aware tone warning; they are kept
// out of EmailContext (which is spread into the AI prompt) and passed straight
// to the modal.
type AiEmailButtonProps = EmailContext & {
  priority?: Priority
  goodPayer?: { onTimeStreak: number } | null
}

export function AiEmailButton({ priority, goodPayer, ...context }: AiEmailButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Sparkles className="h-4 w-4 mr-2 text-primary" />
        Draft follow-up
      </Button>
      <AiEmailModal
        open={open}
        onClose={() => setOpen(false)}
        context={context}
        priority={priority}
        goodPayer={goodPayer}
      />
    </>
  )
}
