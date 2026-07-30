'use client'

import { useEffect, useRef } from 'react'
import { markTemplatesReviewed } from '@/lib/actions/onboarding'

/** Fire-once on mount: stamps the workspace's email templates as "reviewed" for
 *  the first-run onboarding checklist (step 3). The server action is owner-only
 *  and idempotent, so this is a safe best-effort call. Renders nothing. */
export function MarkTemplatesReviewed() {
  const fired = useRef(false)
  useEffect(() => {
    if (fired.current) return
    fired.current = true
    void markTemplatesReviewed()
  }, [])
  return null
}
