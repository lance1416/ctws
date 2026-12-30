import type { CommunicationResponse, ThreadRow } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { CHANNEL_ICON, KIND_ICON } from '../../../platform/ui/icons'
import { KEY } from '../../../platform/ui/buttonStyles'
import { Modal } from '../../../platform/ui/Modal'
import { moreOffersWords } from '../../../platform/ui/MoreOffers'
import { choicesQuery, threadTotalsQuery } from '../api'
import { partyName } from './Parties'
import { titleOf } from '../logic/threads'
import { useLastDay } from './ThreadTable'

/**
 * Add to another thread: threads with someone on the message first, then the others, a thread
 * of the same subject at the top of each with "Same subject". The message keeps its subject; the
 * thread its title.
 */
export function AddToThread({
  message: m,
  onPick,
  onClose,
}: {
  message: CommunicationResponse
  onPick: (thread: ThreadRow, title: string) => void
  onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const box = useRef<HTMLInputElement>(null)
  const listId = useId()
  const composing = useComposing()
  const last = useLastDay()
  const choices = useQuery(choicesQuery(m.id, typed.trim())).data
  const firstWith = m.parties.find((p) => p.role !== 'bcc' && p.type === 'person')
  const groups = [
    {
      name: firstWith ? `With ${firstWith.name}` : 'With the same people',
      rows: choices?.sameParty ?? [],
    },
    { name: 'Other threads', rows: choices?.others ?? [] },
  ].filter((g) => g.rows.length > 0)
  const flat = groups.flatMap((g) => g.rows).filter((c) => c.thread.id !== m.threadId)
  const active = Math.min(at, Math.max(flat.length - 1, 0))
  const pick = (thread: ThreadRow) => onPick(thread, titleOf(thread, thread.otherParty.party))
  // Unsearched, how many more there are is all the threads less these and the message's own.
  const uncounted = choices?.more === null
  const total = useQuery({ ...threadTotalsQuery(), enabled: uncounted }).data?.total
  const more = uncounted ? total && Math.max(total - 1 - flat.length, 0) : choices?.more
  let index = -1
  return (
    <Modal title="Add to another thread" onClose={onClose} initialFocus={box} picker>
      <input
        ref={box}
        role="combobox"
        aria-label="Find a thread"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={flat.length > 0 ? `${listId}-${active}` : undefined}
        placeholder="Find a thread"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value)
          setAt(0)
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          if (composing.composingNow(e)) return
          if (e.key === 'ArrowDown' && flat.length > 0) {
            e.preventDefault()
            setAt((active + 1) % flat.length)
          } else if (e.key === 'ArrowUp' && flat.length > 0) {
            e.preventDefault()
            setAt((active - 1 + flat.length) % flat.length)
          } else if (e.key === 'Enter' && flat[active]) {
            e.preventDefault()
            pick(flat[active].thread)
          }
        }}
        data-bare
        className="h-11 w-full border-b border-line bg-transparent px-3.5 text-ui text-ink placeholder:text-muted"
      />
      <div id={listId} role="listbox" aria-label="Threads" className="max-h-[56vh] overflow-y-auto">
        {groups.map((g) => (
          <div key={g.name} role="group" aria-label={g.name} className="py-1">
            <div className="px-3.5 pt-2 pb-1 text-overline text-muted uppercase">{g.name}</div>
            {g.rows
              .filter((c) => c.thread.id !== m.threadId)
              .map(({ thread, sameSubject }) => {
                index += 1
                const i = index
                const Channel = CHANNEL_ICON[thread.channel]
                const title = titleOf(thread, thread.otherParty.party)
                return (
                  <div
                    key={thread.id}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseEnter={() => setAt(i)}
                    onClick={() => pick(thread)}
                    className={`flex min-h-12 cursor-pointer items-center gap-3 px-3.5 py-1.5 ${
                      i === active ? 'bg-hover' : ''
                    }`}
                  >
                    <Channel size={14} aria-hidden="true" className="shrink-0 text-muted" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-ui text-ink">{title}</span>
                      <span className="truncate text-meta text-muted">
                        {g.name === 'Other threads'
                          ? partyName(thread.otherParty.party)
                          : thread.messageCount === 1
                            ? '1 message'
                            : `${thread.messageCount} messages`}
                      </span>
                    </span>
                    {sameSubject && (
                      <span className="inline-flex h-5 items-center rounded-small bg-meeting-bg px-1.5 text-meta font-medium text-meeting-t">
                        Same subject
                      </span>
                    )}
                    <span className="font-mono text-meta text-muted tabular-nums">
                      {last(thread.lastAt)}
                    </span>
                  </div>
                )
              })}
          </div>
        ))}
        {!!more && (
          <p data-more-offers className="px-3.5 pt-1 pb-2.5 text-meta text-muted">
            {moreOffersWords(more)}
          </p>
        )}
        {choices && flat.length === 0 && (
          <p className="px-3.5 py-4 text-ui text-muted">
            No other thread{typed.trim() ? ' matches' : ''}.
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-line bg-band px-3.5 py-2 text-meta text-muted">
        <KIND_ICON.communication size={12} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          Moving: {messageName(m)}, {last(m.occurredAt)}
        </span>
        <kbd className={KEY}>Enter</kbd>
        to add
      </div>
    </Modal>
  )
}
