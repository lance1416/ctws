import type { CommunicationResponse, Turn } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { problemText } from '../../../platform/http/api'
import { useSaveGate } from '../../../platform/http/online'
import { GATED } from '../../../platform/ui/buttonStyles'
import { useAccountToday } from '../../../shell/auth'
import { DayPickButton } from '../../../shell/dates'
import { communicationKeys, patchMessage } from '../api'
import { nextMonday, replyAs, stepOf, type Step } from '../../../shell/turns'
import { LogMessage } from './LogMessage'

const SMALL = `inline-flex h-7 max-lg:tap items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover ${GATED}`

const ABOUT: Record<Step, string> = {
  'follow-up': 'Follow up on',
  answer: 'Answer',
  'call-back': 'Call back about',
  'get-back': 'Get back about',
}

/** Moves the day of its turn: "Later…", "Move to Mon". */
function useFollowUpOn(message: CommunicationResponse) {
  return useMutation({
    mutationFn: (followUpOn: string) => patchMessage(message.id, { followUpOn }),
    scope: { id: `follow-up:${message.id}` },
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
  })
}

/**
 * What can be done with a message still waiting, on them or on me: reply, which
 * closes it, or move its day, to a day picked (Later) or to next Monday.
 */
export function AwaitingActions({
  message,
  later,
  threadTitle,
}: {
  message: CommunicationResponse & { turn: Exclude<Turn, 'nobody'> }
  /** The thread's name for the reply's tag; its subject when not known. */
  threadTitle?: string | undefined
  /** "Later" picks a day; "monday" moves it to next Monday in one press, as Today does. */
  later: 'pick' | 'monday'
}) {
  const today = useAccountToday()
  const [replying, setReplying] = useState(false)
  const move = useFollowUpOn(message)
  // Both save: offline they are greyed and say why.
  const save = useSaveGate()
  const step = stepOf(message.turn, message.channel)
  const { label, Icon } = replyAs(message)
  // "Follow up on Onsite dates later", "Answer Onsite dates later".
  const about = `${ABOUT[step]} ${messageName(message)}`
  return (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={save.gate(() => setReplying(true))}
        {...save.props}
        aria-label={`${label} ${step === 'call-back' ? 'about' : 'to'} ${messageName(message)}`}
        className={SMALL}
      >
        <Icon size={12} aria-hidden="true" className="text-communication" />
        {label}
      </button>
      {later === 'pick' ? (
        <DayPickButton
          label={`${about} later`}
          text="Later…"
          today={today}
          onPick={(day) => move.mutate(day)}
        />
      ) : message.followUpOn === nextMonday(today) ? null : (
        <button
          type="button"
          disabled={move.isPending}
          onClick={save.gate(() => move.mutate(nextMonday(today)))}
          {...save.props}
          aria-label={`Move to Monday: ${about}`}
          className={SMALL}
        >
          Move to Mon
        </button>
      )}
      {move.isError && (
        <span role="alert" className="w-full text-right text-meta text-stop-t">
          {problemText(move.error)}
        </span>
      )}
      {replying && (
        <LogMessage
          what={{
            kind: 'reply',
            to: message,
            threadTitle: threadTitle ?? messageName(message),
          }}
          onClose={() => setReplying(false)}
          onDone={() => setReplying(false)}
        />
      )}
    </span>
  )
}
