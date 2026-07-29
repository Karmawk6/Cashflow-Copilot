'use client'

import { useState } from 'react'
import { History, ChevronDown, ChevronRight } from 'lucide-react'
import { formatDate } from '@/lib/utils'

export interface SnoozeHistoryEntry {
  id: string
  kind: 'snoozed' | 'unsnoozed'
  /** Preset label for a snooze, e.g. "1 week" / "Custom date". */
  label: string | null
  /** Resurface date for a snooze. */
  snoozedUntil: string | null
  /** When the action happened. */
  at: string
}

/** Item 15 — expandable snooze timeline for a single follow-up item. Shows only
 *  snooze/unsnooze events (newest first), keyed on the follow-up event so it
 *  works for invoice-, proposal-, and ghosted-backed items alike. */
export function SnoozeHistory({ entries }: { entries: SnoozeHistoryEntry[] }) {
  const [open, setOpen] = useState(false)

  if (entries.length === 0) return null

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
        aria-expanded={open}
      >
        <History className="h-3 w-3" />
        History
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
      </button>

      {open && (
        <ul className="mt-1.5 space-y-1 border-l pl-3 ml-1">
          {entries.map((e) => (
            <li key={e.id} className="text-xs text-muted-foreground">
              {e.kind === 'snoozed' ? (
                <>
                  <span className="text-foreground">
                    Snoozed {e.label ?? 'until'}
                    {e.snoozedUntil && <> → {formatDate(e.snoozedUntil)}</>}
                  </span>{' '}
                  <span className="tabular-nums">({formatDate(e.at)})</span>
                </>
              ) : (
                <>
                  <span className="text-foreground">Brought back early</span>{' '}
                  <span className="tabular-nums">({formatDate(e.at)})</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
