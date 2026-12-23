import type { PersonResponse } from '@ctws/contracts'
import { useState, type ComponentType, type ReactNode } from 'react'
import { useSaveGate } from '../../../platform/http/online'
import { shortDay, weekdayDay } from '../../../platform/time/dates'
import { BlockFailed } from '../../../platform/ui/Block'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { GATED } from '../../../platform/ui/buttonStyles'
import { DoneIcon, ForwardIcon, KeepInTouchIcon } from '../../../platform/ui/icons'
import { useAccountToday } from '../../../shell/auth'
import { useRhythm } from '../hooks/useRhythm'
import { rhythmChoices } from '../logic/rhythm'
import { DueTag } from './DueTag'
import { RhythmPick } from './RhythmPick'

const WHAT = 'days to keep in touch'

/**
 * How often to be in touch with someone, in their profile's facts: the rhythm, the circle it is
 * from when it is not their own, and the next day it falls due.
 */
export function KeepInTouchFacts({
  person,
  Fact,
}: {
  person: PersonResponse
  Fact: ComponentType<{ name: string; children: ReactNode }>
}) {
  const today = useAccountToday()
  const { touch, own, set } = useRhythm(person)
  if (!touch.data)
    return touch.isError ? (
      <div className="col-span-2 -mx-3.5 -my-2">
        <BlockFailed what={WHAT} onRetry={() => void touch.refetch()} />
      </div>
    ) : (
      // The room the box takes, so what is under it does not move.
      <div aria-busy="true" className="col-span-2 h-7.5" />
    )
  const { fromCircles, dueOn } = touch.data
  return (
    <>
      <Fact name="How often">
        <span className="-mt-1.25 flex flex-col gap-1">
          <RhythmPick
            label="How often"
            own={own}
            circles={fromCircles?.every ?? null}
            onPick={set}
          />
          {own === null && fromCircles && (
            <span className="text-meta text-muted">from {fromCircles.name}</span>
          )}
        </span>
      </Fact>
      {dueOn && (
        <Fact name="Next">
          {dueOn <= today ? (
            <span className="-my-px flex">
              <DueTag on={dueOn} today={today} />
            </span>
          ) : (
            weekdayDay(dueOn, today)
          )}
        </Fact>
      )}
    </>
  )
}

/** The same on a phone's profile card: one row, whose press opens the list from the foot. */
export function KeepInTouchRow({ person }: { person: PersonResponse }) {
  const today = useAccountToday()
  const save = useSaveGate()
  const [picking, setPicking] = useState(false)
  const { touch, own, set } = useRhythm(person)
  if (!touch.data)
    return touch.isError ? (
      <li>
        <BlockFailed what={WHAT} onRetry={() => void touch.refetch()} />
      </li>
    ) : (
      <li aria-busy="true" className="min-h-14" />
    )
  const { fromCircles, dueOn } = touch.data
  const { value, said, choices } = rhythmChoices(own, fromCircles?.every ?? null)
  return (
    <li>
      <button
        type="button"
        onClick={save.gate(() => setPicking(true))}
        {...save.props}
        className={`flex min-h-14 w-full items-center gap-3 px-3.5 py-2 text-left ${GATED}`}
      >
        <KeepInTouchIcon size={18} aria-hidden="true" className="shrink-0 text-muted" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-prose text-ink">Keep in touch</span>
          <span className="flex flex-wrap gap-x-2.5 text-ui text-muted">
            <span>{said}</span>
            {own === null && fromCircles && <span>from {fromCircles.name}</span>}
          </span>
        </span>
        {dueOn &&
          (dueOn <= today ? (
            <DueTag on={dueOn} today={today} />
          ) : (
            <span className="shrink-0 text-ui text-muted">Next {shortDay(dueOn, today)}</span>
          ))}
        <ForwardIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
      </button>
      {picking && (
        <BottomSheet title="Keep in touch" about={person.name} onClose={() => setPicking(false)}>
          <div role="radiogroup" aria-label="How often" className="flex flex-col px-2 pb-4">
            {choices.map((c) => (
              <button
                key={c.value ?? 'follow'}
                type="button"
                role="radio"
                aria-checked={c.value === value}
                onClick={() => {
                  setPicking(false)
                  if (c.value !== value) set(c.value)
                }}
                className={`flex min-h-12 items-center gap-3 px-2 text-left text-prose text-ink ${
                  fromCircles && c.value === null ? 'border-b border-line' : ''
                }`}
              >
                <span aria-hidden="true" className="flex w-4.5 shrink-0">
                  {c.value === value && <DoneIcon size={18} />}
                </span>
                {c.label}
              </button>
            ))}
          </div>
        </BottomSheet>
      )}
    </li>
  )
}
