import type { MeetingOccurrence } from '@ctws/contracts'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLeaving } from '../../../platform/http/leaving'
import type { EditScope } from '../api'
import type { MeetingForm } from './useMeetingForm'
import { ScopeChoice } from '../components/ScopeChoice'

type Asked = {
  /** The change can be of this date alone: when it is, and how long. */
  canBeOne: boolean
  /** What it writes, to say what that loses. */
  change: Partial<MeetingForm>
  pick: (scope: EditScope) => void
  /** The page goes before it is answered: what was written is kept, unsaved. */
  keep: () => void
}

export type AskScope = (change: Asked) => void

/** Asks, once a value of a repeating meeting is written, which of its meetings it is for. */
export function useScope(meeting: MeetingOccurrence): { ask: AskScope; question: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null)
  const open = useRef<Asked | null>(null)
  const isGone = useRef(false)
  const show = (next: Asked | null) => {
    open.current = next
    setAsked(next)
  }
  const keep = () => {
    open.current?.keep()
    open.current = null
  }
  // Before the boxes in it are gone, which save what is in them as they go.
  useLayoutEffect(() => {
    isGone.current = false
    return () => {
      isGone.current = true
      keep()
    }
  }, [])
  useLeaving((going) => {
    if (going) keep()
  })
  return {
    ask: (change) => (isGone.current ? change.keep() : show(change)),
    question: asked && (
      <ScopeChoice
        meeting={meeting}
        canBeOne={asked.canBeOne}
        change={asked.change}
        onPick={(scope) => {
          show(null)
          asked.pick(scope)
        }}
        onCancel={() => show(null)}
      />
    ),
  }
}
