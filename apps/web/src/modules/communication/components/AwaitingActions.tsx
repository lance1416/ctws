import type { CommunicationResponse } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { problemText } from '../../../platform/http/api'
import { useSaveGate } from '../../../platform/http/online'
import { GATED } from '../../../platform/ui/buttonStyles'
import { ReplyIcon } from '../../../platform/ui/icons'
import { useAccountToday } from '../../../shell/auth'
import { DayPickButton } from '../../../shell/dates'
import { communicationKeys, patchMessage } from '../api'
import { nextMonday } from '../logic/followUp'
import { LogMessage } from './LogMessage'

const SMALL = `inline-flex h-7 max-lg:tap items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover ${GATED}`

/** Moves a waiting message's follow-up day: "Later", "Follow up Mon". */
function useFollowUpOn(message: CommunicationResponse) {
  return useMutation({
    mutationFn: (followUpOn: string) => patchMessage(message.id, { followUpOn }),
    scope: { id: `follow-up:${message.id}` },
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
  })
}

/**
 * What can be done with a message still waiting: reply, which
 * closes it, or move its follow-up day, to a day picked (Later) or to next Monday.
 */
export function AwaitingActions({
  message,
  later,
  threadTitle,
}: {
  message: CommunicationResponse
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
  const about = message.subject ?? 'the message'
  return (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={save.gate(() => setReplying(true))}
        {...save.props}
        aria-label={`Reply to ${about}`}
        className={SMALL}
      >
        <ReplyIcon size={12} aria-hidden="true" className="text-communication" />
        Reply
      </button>
      {later === 'pick' ? (
        <DayPickButton
          label={`Follow up on ${about} later`}
          text="Later"
          today={today}
          onPick={(day) => move.mutate(day)}
        />
      ) : (
        <button
          type="button"
          disabled={move.isPending}
          onClick={save.gate(() => move.mutate(nextMonday(today)))}
          {...save.props}
          aria-label={`Follow up on ${about} Monday`}
          className={SMALL}
        >
          Follow up Mon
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
            threadTitle: threadTitle ?? message.subject ?? 'No subject',
          }}
          onClose={() => setReplying(false)}
          onDone={() => setReplying(false)}
        />
      )}
    </span>
  )
}
