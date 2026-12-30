import type { PersonId } from '@ctws/contracts'
import { avatarInitials, splitName, workplaceOf } from '@ctws/core'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { sameJson } from '../../../platform/forms/kept'
import { makeOnce, type MakeOnce } from '../../../platform/forms/saves'
import type { InBox } from '../../../platform/forms/ValueBox'
import { ValueWindow } from '../../../platform/forms/ValueWindow'
import { refusalText } from '../../../platform/http/retry'
import { newUuid } from '../../../platform/http/saveEditor'
import { useComposing } from '../../../platform/keyboard/composition'
import { Avatar } from '../../../platform/ui/Avatar'
import { boxed } from '../../../platform/ui/formStyles'
import { ADD_BUTTON, ADD_SIGN } from '../../../platform/ui/inline'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { NewChoice } from '../../../shell/connections'
import { peopleKey, quickPerson, usePeople } from '../../people'

/** As many as the server takes. */
const MOST = 50

/** Someone not there yet: made by their name once the window is set. */
type Fresh = { key: string; name: string; make: MakeOnce; isIn: boolean }

/** Someone in the list, ticked or not. */
function Someone({
  name,
  avatar,
  workplace,
  isIn,
  onTick,
}: {
  name: string
  avatar: ReactNode
  workplace?: string | null
  isIn: boolean
  onTick: (isIn: boolean) => void
}) {
  return (
    <li>
      <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-control px-1.5 text-ui text-ink hover:bg-hover max-lg:min-h-11">
        <input
          type="checkbox"
          aria-label={name}
          checked={isIn}
          onChange={(e) => onTick(e.target.checked)}
          className="size-4 shrink-0 accent-ink"
        />
        {avatar}
        <span className="min-w-0 truncate">{name}</span>
        <span className="min-w-0 flex-1 truncate text-right text-meta text-muted">{workplace}</span>
      </label>
    </li>
  )
}

/**
 * The window that says who attends, wherever it opens from: everyone known, found by name, ticked
 * where they are in it, those in it first; and someone not known yet, by the name typed.
 */
function useAttendingWindow(start: PersonId[], save: (next: PersonId[]) => void) {
  const known = usePeople().data
  const people = known ?? []
  const [chosen, setChosen] = useState(start)
  const [fresh, setFresh] = useState<Fresh[]>([])
  const [asked, setAsked] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const { bind, composingNow } = useComposing()
  const typed = asked.trim()
  const words = typed.toLocaleLowerCase()
  const isAsked = (p: { name: string }) => p.name.toLocaleLowerCase().includes(words)
  // In the order it opened in: a row does not move as it is ticked.
  const rows = [
    ...people.filter((p) => start.includes(p.id)),
    ...people.filter((p) => !start.includes(p.id)),
  ].filter(isAsked)
  const made = fresh.filter(isAsked)
  const coming = fresh.filter((f) => f.isIn)
  const isTooMany = chosen.length + coming.length > MOST
  const set = useMutation({
    mutationFn: async () => {
      const ids: PersonId[] = []
      for (const f of coming) ids.push((await quickPerson(f.name, f.make)).id)
      return ids
    },
    // Waited for: who attends is said by the names in that list.
    meta: { changes: ['person'], awaits: [peopleKey], ownsError: true },
    onSuccess: (ids) => save([...chosen, ...ids]),
  })
  const addNew = () => {
    setFresh([{ key: newUuid(), name: typed, make: makeOnce({ ids: {} }), isIn: true }, ...fresh])
    setAsked('')
    box.current?.focus()
  }
  // Not before it is known who there is.
  const canAdd = typed !== '' && known !== undefined
  return {
    title: 'Attending',
    canSet: !isTooMany && (coming.length > 0 || !sameJson([...chosen].sort(), [...start].sort())),
    onSet: () => (coming.length > 0 ? set.mutateAsync() : save(chosen)),
    children: (
      <>
        <input
          ref={box}
          type="search"
          aria-label="Find a person"
          placeholder="Find a person"
          value={asked}
          {...bind}
          onChange={(e) => setAsked(e.target.value)}
          // Enter while looking for someone is not yet the end of it. With nobody found it is the
          // new one, as in Connect.
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !words || composingNow(e)) return
            e.preventDefault()
            if (canAdd && rows.length + made.length === 0) addNew()
          }}
          className={`${boxed} w-full`}
        />
        <ul aria-label="People" className="-mx-1.5 flex max-h-64 flex-col overflow-y-auto">
          {made.map((f) => (
            <Someone
              key={f.key}
              name={f.name}
              avatar={<Avatar initials={avatarInitials(splitName(f.name))} photo={null} />}
              isIn={f.isIn}
              onTick={(isIn) => setFresh(fresh.map((o) => (o === f ? { ...o, isIn } : o)))}
            />
          ))}
          {rows.map((p) => (
            <Someone
              key={p.id}
              name={p.name}
              avatar={<Avatar initials={avatarInitials(p)} photo={p.avatarId} />}
              workplace={workplaceOf(p)}
              isIn={chosen.includes(p.id)}
              onTick={(isIn) =>
                setChosen((was) => (isIn ? [...was, p.id] : was.filter((id) => id !== p.id)))
              }
            />
          ))}
          {rows.length + made.length === 0 && (
            <li className="px-1.5 py-2 text-ui text-muted">
              {words ? `Nobody called “${typed}”.` : 'No people yet.'}
            </li>
          )}
        </ul>
        {canAdd && (
          <div className="-mx-1.5 -mt-3">
            <NewChoice type="person" words={typed} as="div" edge="px-1.5" onPress={addNew} />
          </div>
        )}
        {isTooMany && (
          <p role="alert" className="text-meta text-stop-t">
            A meeting has at most {MOST} people besides you.
          </p>
        )}
        {set.isError && (
          <p role="alert" className="text-meta text-stop-t">
            {refusalText(set.error) ?? 'Couldn’t save it. Try again.'}
          </p>
        )}
      </>
    ),
  }
}

/** Who attends a meeting there is, under the names on its page. */
export function AttendingBox({
  box,
  start,
  onSet,
}: {
  box: InBox
  start: PersonId[]
  onSet: (next: PersonId[]) => void
}) {
  return (
    <ValueWindow box={box} onClose={() => box.done(true)} {...useAttendingWindow(start, onSet)} />
  )
}

/** Who is to attend a new one, from a “+”. */
export function AddAttending(props: { start: PersonId[]; onSet: (next: PersonId[]) => void }) {
  const [isOpen, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  // The window goes with the button it hangs from: the focus is given to the one that is there.
  useEffect(() => {
    if (wasOpen.current && !isOpen) button.current?.focus()
    wasOpen.current = isOpen
  }, [isOpen])
  const plus = (
    <button
      ref={button}
      type="button"
      aria-label="Add Attendees"
      onClick={() => setOpen(true)}
      className={ADD_BUTTON}
    >
      {ADD_SIGN}
    </button>
  )
  return isOpen ? <OpenAttending {...props} plus={plus} onClose={() => setOpen(false)} /> : plus
}

function OpenAttending({
  start,
  onSet,
  plus,
  onClose,
}: {
  start: PersonId[]
  onSet: (next: PersonId[]) => void
  plus: ReactElement
  onClose: () => void
}) {
  return <SetWindow trigger={plus} onClose={onClose} {...useAttendingWindow(start, onSet)} />
}
