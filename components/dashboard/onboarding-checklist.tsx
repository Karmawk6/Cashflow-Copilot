'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Circle, X, ArrowRight, Rocket } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useRunAction } from '@/lib/hooks/use-run-action'
import { dismissOnboardingChecklist } from '@/lib/actions/onboarding'

export interface OnboardingStep {
  key: string
  label: string
  hint: string
  href: string
  done: boolean
}

export function OnboardingChecklist({ steps }: { steps: OnboardingStep[] }) {
  const [hidden, setHidden] = useState(false)
  const { run } = useRunAction()
  const autoDismissed = useRef(false)

  const doneCount = steps.filter((s) => s.done).length
  const total = steps.length
  const allDone = doneCount === total
  const pct = Math.round((doneCount / total) * 100)

  // "Hide permanently once all four are done": persist a 'completed' dismissal
  // exactly once, then the server stops rendering the card on the next load.
  useEffect(() => {
    if (allDone && !autoDismissed.current) {
      autoDismissed.current = true
      run(() => dismissOnboardingChecklist('completed'))
    }
  }, [allDone, run])

  if (hidden) return null

  const handleDismiss = () => {
    setHidden(true)
    run(() => dismissOnboardingChecklist('dismissed'))
  }

  if (allDone) {
    return (
      <Card className="border-success/30 bg-success/5">
        <CardContent className="flex items-center gap-3 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-success/10">
            <CheckCircle2 className="h-5 w-5 text-success" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">You&apos;re all set 🎉</p>
            <p className="text-xs text-muted-foreground">
              Your workspace is ready — Duebird is watching for follow-ups now.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss"
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <Rocket className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-sm font-semibold leading-none">Finish setting up your workspace</p>
              <p className="text-xs text-muted-foreground mt-1">
                {doneCount} of {total} done — a few steps to your first follow-up.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss checklist"
            className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {steps.map((step) =>
          step.done ? (
            <div
              key={step.key}
              className="flex items-center gap-3 rounded-lg border border-transparent p-3 text-sm"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              <span className="text-muted-foreground line-through">{step.label}</span>
            </div>
          ) : (
            <Link
              key={step.key}
              href={step.href}
              className="group flex items-center justify-between rounded-lg border p-3 text-sm hover:bg-accent transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="font-medium">{step.label}</div>
                  <div className="text-xs text-muted-foreground truncate">{step.hint}</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
          )
        )}
      </CardContent>
    </Card>
  )
}
