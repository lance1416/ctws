import {
  type ConnectionField,
  type ConnectionPairResponse,
  OBJECT_TYPES,
  type ObjectType,
  type UndoStep,
} from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { makeOnce } from '../../platform/forms/saves'
import { NoAnswerError, useSaveGate } from '../../platform/http/online'
import { ifStill } from '../../platform/http/ifStill'
import { asReplaced } from '../../platform/http/replaced'
import { refusalText } from '../../platform/http/retry'
import { useComposing } from '../../platform/keyboard/composition'
import { BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { BUTTON, GATED, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import { forgetDraft, keepDraft, keptDraft } from '../../platform/ui/drafts'
import { field as FIELD } from '../../platform/ui/formStyles'
import { AlertIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import type { Subject } from '../layout/subject'
import { useRegistry } from '../registry'
import { quickProject } from '../projects/quickProject'
import { KindBadge } from '../search/SearchDialog'
import { connect, JOINED, endOf, lineKey, pairQuery, sayWhy } from './api'
import type { Chosen } from './ConnectWindow'
import { useTakeBack } from './useDisconnect'
import { whyLines } from './why'
import { alreadyConnectedTo, connectedTo, wordOf } from './words'

/** The contract's most for a line of why. */
const MOST = 1000
/** And for what someone is where they work. */
const MOST_ROLE = 200

type How = 'field' | 'link'

/** The second step: how the two are connected where there is a choice, and why, if you like. */
export function SayHow({
  of,
  chosen,
  onChange,
  onClose,
}: {
  of: Subject
  chosen: Chosen
  onChange: () => void
  onClose: () => void
}) {
  const there =
    chosen.id === null ? null : { type: chosen.type, id: chosen.id, title: chosen.title }
  // Read once: read again while a reason is written, it would take the box away.
  const [known, setKnown] = useState<ConnectionPairResponse | null>(null)
  const pair = useQuery({
    ...pairQuery(endOf(of), there ?? endOf(of)),
    enabled: there !== null && known === null,
    // As it stands now, not as it stood when this window was last open.
    staleTime: 0,
  })
  if (known === null && pair.data && !pair.isFetching && !pair.isError) setKnown(pair.data)
  const card = <ChosenCard chosen={chosen} onChange={onChange} />
  if (there && !known && pair.isError)
    return (
      <div className="pb-4">
        {card}
        <BlockFailed phrase="how they are connected" onRetry={() => void pair.refetch()} />
      </div>
    )
  if (there && !known)
    return (
      <div className="pb-4">
        {card}
        <SkeletonRows rows={2} />
      </div>
    )
  return <HowForm of={of} chosen={chosen} pair={known} onChange={onChange} onClose={onClose} />
}

function HowForm({
  of,
  chosen,
  pair,
  onChange,
  onClose,
}: {
  of: Subject
  chosen: Chosen
  /** Null for one that is not made yet. */
  pair: ConnectionPairResponse | null
  onChange: () => void
  onClose: () => void
}) {
  const ids = useId()
  const { creates } = useRegistry()
  const say = useUndo()
  const takeBack = useTakeBack()
  const { gate, props: gated } = useSaveGate()
  const { bind, composingNow } = useComposing()
  const [make] = useState(() => makeOnce({ ids: {} }))
  const linked = pair?.reasons.find((r) => r.how === 'linked') ?? null
  // Said already by a field or a link; a mention or a third thing is no connection of its own.
  const isThere = pair?.reasons.some((r) => r.how === 'field' || r.how === 'linked') ?? false
  const words = pair ? whyLines({ ...chosen, reasons: pair.reasons }, of).join(', ') : ''
  // One made here has no job yet, so there is nothing to ask.
  const field =
    pair?.field ??
    (chosen.id === null && isJob(of.type, chosen.type)
      ? ({ field: 'works-at', state: 'free', holds: null } as const)
      : null)
  // Nothing is chosen for them: a job that is not one must not be saved by accident.
  const [how, setHow] = useState<How | null>(null)
  const [isUnsaid, setUnsaid] = useState(false)
  const choose = (next: How) => {
    setHow(next)
    setUnsaid(false)
  }
  const [name, setName] = useState(chosen.title)
  // Kept for the tab: a session that ends under the window does not lose them.
  const draft = `connect:${of.id}:${chosen.id ?? `${chosen.type}:${chosen.title}`}`
  const [why, setWhy] = useState(() => keptDraft<string>(draft) ?? linked?.note ?? '')
  const typeWhy = (next: string) => {
    setWhy(next)
    keepDraft(draft, next === (linked?.note ?? '') ? null : next)
  }
  // Where they start to work there, the line is what they are there, and is kept with the job.
  const isRole = !isThere && field?.field === 'works-at' && how === 'field'
  const letGo = () => forgetDraft(draft)
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])
  const isNew = chosen.id === null
  const first = useRef<HTMLInputElement>(null)
  const choices = useRef<HTMLFieldSetElement>(null)
  useEffect(() => (first.current ?? choices.current?.querySelector('input'))?.focus(), [])

  const write = useMutation({
    mutationFn: async (): Promise<{ title: string; undo: (() => Promise<unknown>) | null }> => {
      const note = why.trim() || null
      if (isThere && linked) {
        const { relationId, note: was } = linked
        if (note !== was) await sayWhy(relationId, note)
        return {
          title: chosen.title,
          undo:
            note === was
              ? null
              : () =>
                  takeBack([
                    {
                      do: 'why',
                      relationId,
                      ...asReplaced(lineKey(relationId), { note: was, ...ifStill({ note }) }),
                    } satisfies UndoStep,
                  ]),
        }
      }
      let to = { type: chosen.type, id: chosen.id ?? '', title: chosen.title }
      if (isNew) {
        const quick =
          chosen.type === 'project'
            ? quickProject
            : creates.find((c) => c.kind === chosen.type)?.quick
        if (!quick) throw new Error(`a ${chosen.type} cannot be made here`)
        to = { type: chosen.type, ...(await quick(name.trim(), make)) }
      }
      const { undo } = await connect({
        from: endOf(of),
        to: endOf(to),
        ...(isRole ? { jobTitle: note } : note ? { why: note } : {}),
        ...(field && !isThere
          ? { as: how ?? 'link', ...(isTaken && how === 'field' ? { move: true } : {}) }
          : {}),
      })
      return { title: to.title, undo: undo.length > 0 ? () => takeBack(undo) : null }
    },
    meta: { changes: OBJECT_TYPES, awaits: JOINED, ownsError: true },
    onSuccess: ({ title, undo }) => {
      letGo()
      onClose()
      const said = isThere ? `Reason saved for “${title}”` : connectedTo(title)
      if (undo) say.offer({ said, undo })
      else say.note(isThere ? alreadyConnectedTo(title) : said)
    },
    // The window says it, while it is there.
    onError: (error) => {
      if (isHere.current) return
      const what = isNew ? name.trim() : chosen.title
      say.failed(
        () => write.mutate(),
        refusalText(error),
        isThere ? `Couldn’t save the reason for ${what}` : `Couldn’t connect ${what}`,
      )
    },
  })
  const isTaken = field?.state === 'taken'
  const { project, other } = sides(of, chosen)
  const nothing = (isNew && name.trim() === '') || (isThere && why.trim() === (linked?.note ?? ''))
  const asksHow = !isThere && field !== null && field.state !== 'here'
  const isTooLong = isRole && why.trim().length > MOST_ROLE
  const press = gate(() => {
    if (nothing || write.isPending || isTooLong) return
    if (asksHow && how === null) {
      setUnsaid(true)
      choices.current?.querySelector('input')?.focus()
      return
    }
    write.mutate()
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        press()
      }}
      onKeyDown={(e) => {
        // The Enter that ends a word being composed is not the form's.
        if (e.key === 'Enter' && composingNow(e)) e.preventDefault()
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-5 max-lg:pt-4">
        <ChosenCard chosen={chosen} onChange={write.isPending ? null : onChange} />
        {isNew && (
          <label className="flex flex-col gap-1.5 px-5 max-lg:px-4">
            <span className="text-ui font-medium text-ink">Name</span>
            <input
              ref={first}
              value={name}
              maxLength={200}
              {...bind}
              onChange={(e) => setName(e.target.value)}
              className={FIELD}
            />
          </label>
        )}
        {isThere && pair && (
          <p
            role="status"
            className="mx-5 rounded-control bg-hover px-3 py-2 text-ui text-ink max-lg:mx-4"
          >
            {of.title} and {chosen.title} are connected already
            {words ? `: ${words}` : '.'}
          </p>
        )}
        {!isThere && isTaken && field.holds && (
          <p className="mx-5 flex items-start gap-2 rounded-control bg-warn-bg px-3 py-2 text-ui text-ink max-lg:mx-4">
            <AlertIcon size={14} aria-hidden="true" className="mt-0.75 shrink-0 text-warn-t" />
            <span>{takenWords(field.field, field.holds.title, other.type)}</span>
          </p>
        )}
        {asksHow && (
          <fieldset
            ref={choices}
            aria-describedby={isUnsaid ? `${ids}-unsaid` : undefined}
            className="flex flex-col gap-1 px-5 max-lg:px-4"
          >
            <legend className="mb-1 text-ui font-medium text-ink">How</legend>
            <HowChoice
              name={`${ids}-how`}
              isChosen={how === 'field'}
              onChoose={() => choose('field')}
            >
              {isTaken ? `Move it to ${project.title}` : fieldChoice(field.field, of, chosen)}
            </HowChoice>
            <HowChoice
              name={`${ids}-how`}
              isChosen={how === 'link'}
              onChoose={() => choose('link')}
              under={
                isTaken && field.field === 'project' ? 'It shows on both projects.' : undefined
              }
            >
              {isTaken ? 'Leave it there and connect it' : 'Connected in another way'}
            </HowChoice>
            {isUnsaid && (
              <p id={`${ids}-unsaid`} role="alert" className="text-ui text-stop-t">
                Choose how they are connected
              </p>
            )}
          </fieldset>
        )}
        <div className="flex flex-col gap-1.5 px-5 max-lg:px-4">
          <label htmlFor={`${ids}-why`} className="text-ui font-medium text-ink">
            {isRole ? 'Role' : 'Reason'} <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id={`${ids}-why`}
            ref={isNew || asksHow ? undefined : first}
            value={why}
            maxLength={isRole ? MOST_ROLE : MOST}
            {...bind}
            onChange={(e) => typeWhy(e.target.value)}
            aria-invalid={isTooLong || undefined}
            aria-describedby={`${ids}-hint`}
            placeholder={isRole ? 'For example: recruiter' : 'For example: client'}
            className={FIELD}
          />
          <p id={`${ids}-hint`} className="text-meta text-muted">
            Shows on the page of {of.title} and on the page of{' '}
            {isNew ? name.trim() || `the new ${wordOf(chosen.type)}` : chosen.title}.
          </p>
          {isTooLong && (
            <p role="alert" className="text-ui text-stop-t">
              A role has at most {MOST_ROLE} characters
            </p>
          )}
        </div>
        {write.isError && (
          <p role="alert" className="px-5 text-ui text-stop-t max-lg:px-4">
            {refusalText(write.error) ??
              (write.error instanceof NoAnswerError
                ? 'Not saved: no answer from the server. What you wrote is still here. Try again.'
                : 'Not saved. What you wrote is still here. Try again.')}
          </p>
        )}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3 max-lg:px-4 max-lg:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-lg:*:flex-1 max-lg:*:justify-center">
        <button
          type="button"
          onClick={() => {
            letGo()
            onClose()
          }}
          className={BUTTON.secondary}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={nothing || write.isPending}
          {...gated}
          className={`${BUTTON.primary} ${GATED}`}
        >
          {isThere ? 'Save the reason' : 'Connect'}
          <kbd className={`${KEY_ON_INK} max-lg:hidden`}>Enter</kbd>
        </button>
      </div>
    </form>
  )
}

function ChosenCard({
  chosen,
  onChange,
}: {
  chosen: Chosen
  /** Null while it is being saved. */
  onChange: (() => void) | null
}) {
  const isNew = chosen.id === null
  const { Mark } = useRegistry().relationFor(chosen.type)
  return (
    <div className="mx-5 flex min-h-12 items-center gap-3 rounded-control border border-line px-3 py-1.5 max-lg:mx-4">
      {chosen.thing && Mark ? <Mark thing={chosen.thing} /> : <KindBadge type={chosen.type} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span title={chosen.title} className="truncate text-ui font-medium text-ink">
          {isNew ? `New ${wordOf(chosen.type)}` : chosen.title}
        </span>
        {!isNew && (
          <span className="text-meta text-muted first-letter:uppercase">{wordOf(chosen.type)}</span>
        )}
      </span>
      <button
        type="button"
        disabled={!onChange}
        onClick={onChange ?? undefined}
        className={BUTTON.inline}
      >
        Change
      </button>
    </div>
  )
}

function HowChoice({
  name,
  isChosen,
  onChoose,
  under,
  children,
}: {
  name: string
  isChosen: boolean
  onChoose: () => void
  under?: string | undefined
  children: ReactNode
}) {
  return (
    <label className="flex min-h-7 items-start gap-2.5 text-ui text-ink max-lg:min-h-11 max-lg:items-center">
      <input
        type="radio"
        name={name}
        checked={isChosen}
        onChange={onChoose}
        className="mt-0.75 size-3.5 shrink-0 accent-ink max-lg:mt-0"
      />
      <span className="flex min-w-0 flex-col">
        <span className="wrap-anywhere">{children}</span>
        {under && <span className="text-meta text-muted">{under}</span>}
      </span>
    </label>
  )
}

type Side = { type: ObjectType; title: string }

/** Which of the two is the project, where one is. */
const sides = (of: Side, chosen: Side) =>
  chosen.type === 'project' ? { project: chosen, other: of } : { project: of, other: chosen }

function takenWords(field: ConnectionField, holds: string, type: ObjectType): string {
  const one = wordOf(type)
  if (field === 'project') return `It is in ${holds} now. A ${one} is in one project.`
  if (field === 'recommended') return `${holds} recommended it. A reading has one person for that.`
  return `It is with ${holds} now. It can be with one at a time.`
}

/** Whether the two can be connected by a job. */
const isJob = (a: ObjectType, b: ObjectType) =>
  (a === 'person' && b === 'organisation') || (a === 'organisation' && b === 'person')

/** The special connection two kinds can have, in a sentence of its own. */
function fieldChoice(field: ConnectionField, of: Side, chosen: Side): string {
  const person = of.type === 'person' ? of : chosen
  const organisation = of.type === 'organisation' ? of : chosen
  const { project } = sides(of, chosen)
  switch (field) {
    case 'project':
    case 'member':
      return `In ${project.title}`
    case 'attending':
      return `${person.title} attends it`
    case 'works-at':
      return `Works at ${organisation.title}`
    case 'recommended':
      return `${person.title} recommended it`
    case 'party':
      return `The message is with ${of.type === 'communication' ? chosen.title : of.title}`
    case 'note-on':
      return 'The note is about it'
    case 'parent':
    case 'subtask':
      return 'One is part of the other'
    case 'waiting-on':
    case 'waited-on-by':
      return 'One waits for the other'
  }
}
