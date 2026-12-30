import { REPEAT_UNITS, type Repeat, type TaskResponse } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { problemText } from '../../../platform/http/api'
import { shortDay } from '../../../platform/time/dates'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { Button } from '../../../platform/ui/Button'
import { radioKeys } from '../../../platform/ui/choiceKeys'
import { boxed } from '../../../platform/ui/formStyles'
import { DoneIcon, InfoIcon, RepeatIcon } from '../../../platform/ui/icons'
import { Modal } from '../../../platform/ui/Modal'
import { usePhone } from '../../../platform/ui/phone'
import { Segmented } from '../../../platform/ui/Segmented'
import { DayField } from '../../../shell/dates'
import { patchTask } from '../api'
import {
  afterDoneFrom,
  repeatName,
  ruleChoices,
  ruleUntil,
  splitUntil,
  type RuleChoice,
} from '../logic/repeat'
import { WRITE_AWAITS } from '../api'

type Unit = (typeof REPEAT_UNITS)[number]
const UNIT_WORDS: Record<Unit, string> = { day: 'days', week: 'weeks', month: 'months' }

/**
 * How a task repeats, chosen in two ways: on a schedule counted from its date, or a while after
 * it is done. Nothing is written until Set.
 */
export function RepeatEditor({
  task,
  base,
  today,
  onClose,
}: {
  task: TaskResponse
  /** The day the rule counts from, and which of the task's dates that is. */
  base: { day: string; from: 'plan' | 'due' }
  today: string
  onClose: () => void
}) {
  const phone = usePhone()
  const now = task.repeat
  const stored = now?.kind === 'rule' ? splitUntil(now.rule) : null
  const [tab, setTab] = useState<'rule' | 'after'>(now?.kind === 'after' ? 'after' : 'rule')
  const [rule, setRule] = useState<string | null>(stored?.rule ?? null)
  const [until, setUntil] = useState<string | null>(stored?.until ?? null)
  const [ends, setEnds] = useState<'never' | 'date'>(stored?.until ? 'date' : 'never')
  const [every, setEvery] = useState(String(now?.kind === 'after' ? now.every : 1))
  const [unit, setUnit] = useState<Unit>(now?.kind === 'after' ? now.unit : 'day')

  const offered = ruleChoices(base.day)
  // A rule set elsewhere that the list does not offer stays a choice, named in words.
  const kept: RuleChoice[] =
    stored && !offered.some((c) => c.rule === stored.rule)
      ? [{ rule: stored.rule, label: repeatName({ kind: 'rule', rule: stored.rule }, today) }]
      : []

  const count = Number(every)
  const countOk = Number.isInteger(count) && count >= 1 && count <= 365
  const endsEarly = ends === 'date' && until !== null && until < base.day
  const endsOk = ends === 'never' || rule === null || (until !== null && !endsEarly)
  const chosen: Repeat | null =
    tab === 'after'
      ? { kind: 'after', every: count, unit }
      : rule === null
        ? null
        : { kind: 'rule', rule: ruleUntil(rule, ends === 'date' ? until : null) }

  const save = useMutation({
    mutationFn: (repeat: Repeat | null) => patchTask(task.id, { repeat }),
    meta: { changes: ['task'], awaits: WRITE_AWAITS, ownsError: true },
    onSuccess: onClose,
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (tab === 'after' ? !countOk : !endsOk) return
    if (JSON.stringify(chosen) === JSON.stringify(now)) return onClose()
    save.mutate(chosen)
  }

  const panel = useId()
  const countWhy = useId()
  const body = (
    <form onSubmit={submit} className="flex flex-col gap-3 px-4 pt-1 pb-4 lg:px-5 lg:pt-4">
      <Segmented
        label="How it repeats"
        segments={[
          { id: 'rule', label: 'On a schedule' },
          { id: 'after', label: 'After done' },
        ]}
        current={tab}
        onPick={(id) => setTab(id === 'after' ? 'after' : 'rule')}
        controls={panel}
      />
      <div id={panel} role="tabpanel" className="flex flex-col gap-3">
        {tab === 'rule' ? (
          <>
            <div
              role="radiogroup"
              aria-label="Repeats"
              onKeyDown={radioKeys}
              className="-mx-1.5 flex flex-col"
            >
              {[{ rule: null, label: 'Does not repeat' }, ...offered, ...kept].map((c) => (
                <RuleRow
                  key={c.rule ?? 'none'}
                  label={c.label}
                  chosen={rule === c.rule}
                  onPick={() => setRule(c.rule)}
                />
              ))}
            </div>
            {rule !== null && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-ui text-muted">Ends</span>
                <Segmented
                  label="Ends"
                  picks
                  segments={[
                    { id: 'never', label: 'Never' },
                    { id: 'date', label: 'On a date' },
                  ]}
                  current={ends}
                  onPick={(id) => setEnds(id === 'date' ? 'date' : 'never')}
                />
                {ends === 'date' && (
                  <DayField
                    label="Last day"
                    toward="coming"
                    value={until}
                    onChange={setUntil}
                    today={today}
                    className="w-36"
                  />
                )}
              </div>
            )}
            {rule !== null && endsEarly && (
              <p role="alert" className="text-ui text-stop-t">
                It ends before it starts, on {shortDay(base.day, today)}.
              </p>
            )}
            <Hint>
              {`Counts from the ${base.from === 'plan' ? 'plan' : 'due'} date, ${shortDay(base.day, today)}. The next one is made when you finish this one.`}
            </Hint>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                aria-label="How many"
                aria-invalid={!countOk || undefined}
                aria-describedby={countOk ? undefined : countWhy}
                value={every}
                onChange={(e) => setEvery(e.target.value)}
                className={`${boxed} w-16 tabular-nums`}
              />
              <Segmented
                label="Unit"
                picks
                segments={REPEAT_UNITS.map((u) => ({ id: u, label: UNIT_WORDS[u] }))}
                current={unit}
                onPick={(id) => setUnit(REPEAT_UNITS.find((u) => u === id) ?? 'day')}
              />
              <span className="text-ui text-ink">after done</span>
            </div>
            <Hint>
              {countOk ? (
                `Finish it on ${shortDay(today, today)} and the next one is planned for ${shortDay(afterDoneFrom(today, count, unit), today)}.`
              ) : (
                <span id={countWhy} role="alert">
                  A number from 1 to 365.
                </span>
              )}
            </Hint>
          </>
        )}
      </div>
      {save.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(save.error) ?? 'Couldn’t save it. Try again.'}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
        <Button look="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          look="primary"
          type="submit"
          disabled={save.isPending || (tab === 'after' ? !countOk : !endsOk)}
        >
          Set
        </Button>
      </div>
    </form>
  )

  if (phone)
    return (
      <BottomSheet title="Repeat" about={task.title} onClose={onClose}>
        {body}
      </BottomSheet>
    )
  return (
    <Modal title="Repeat" onClose={onClose} dismissLabel={null} narrow>
      {body}
    </Modal>
  )
}

function RuleRow({
  label,
  chosen,
  onPick,
}: {
  label: string
  chosen: boolean
  onPick: () => void
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      tabIndex={chosen ? 0 : -1}
      onClick={onPick}
      className={`flex h-8 items-center gap-2 rounded-control px-1.5 text-left text-ui text-ink hover:bg-hover max-lg:tap ${chosen ? 'bg-select' : ''}`}
    >
      <span className="flex-1">{label}</span>
      {chosen && <DoneIcon size={14} aria-hidden="true" className="text-muted" />}
    </button>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-1.5 text-meta text-muted">
      <InfoIcon size={12} aria-hidden="true" className="mt-[0.2em] shrink-0" />
      <span>{children}</span>
    </p>
  )
}

/** The icon a repeating task wears after its name, its rule said on hover and to a reader. */
export function RepeatMark({ repeat, today }: { repeat: Repeat; today: string }) {
  const said = repeatName(repeat, today)
  return (
    <span
      role="img"
      aria-label={`Repeats: ${said}`}
      title={said}
      className="inline-flex shrink-0 text-muted"
    >
      <RepeatIcon size={12} aria-hidden="true" />
    </span>
  )
}
