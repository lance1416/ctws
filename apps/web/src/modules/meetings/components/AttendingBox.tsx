import type { PersonId } from '@ctws/contracts'
import { avatarInitials, workplaceOf } from '@ctws/core'
import { useState } from 'react'
import { sameJson } from '../../../platform/forms/kept'
import type { InBox } from '../../../platform/forms/ValueBox'
import { Avatar } from '../../../platform/ui/Avatar'
import { boxed } from '../../../platform/ui/formStyles'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { usePeople } from '../../people'
import { BOX_TRIGGER } from './boxTrigger'

/** As many as the server takes. */
const MOST = 50

/** Everyone known, found by name, ticked where they are in it: those in it first. */
export function AttendingBox({
  describedBy,
  done,
  start,
  onSet,
}: InBox & { start: PersonId[]; onSet: (next: PersonId[]) => void }) {
  const people = usePeople().data ?? []
  const [chosen, setChosen] = useState(start)
  const [asked, setAsked] = useState('')
  const words = asked.trim().toLocaleLowerCase()
  // In the order it opened in: a row does not move as it is ticked.
  const rows = [
    ...people.filter((p) => start.includes(p.id)),
    ...people.filter((p) => !start.includes(p.id)),
  ].filter((p) => p.name.toLocaleLowerCase().includes(words))
  const isTooMany = chosen.length > MOST
  return (
    <SetWindow
      title="Attending"
      trigger={
        <button type="button" aria-describedby={describedBy} className={BOX_TRIGGER}>
          {chosen.length === 0 ? 'You' : `You and ${chosen.length} more`}
        </button>
      }
      canSet={!isTooMany && !sameJson([...chosen].sort(), [...start].sort())}
      onSet={() => onSet(chosen)}
      onClose={() => done(true)}
    >
      <input
        type="search"
        aria-label="Find a person"
        placeholder="Find a person"
        value={asked}
        onChange={(e) => setAsked(e.target.value)}
        // Enter while looking for someone is not yet the end of it.
        onKeyDown={(e) => {
          if (e.key === 'Enter' && words) e.preventDefault()
        }}
        className={`${boxed} w-full`}
      />
      <ul aria-label="People" className="-mx-1.5 flex max-h-64 flex-col overflow-y-auto">
        {rows.map((p) => (
          <li key={p.id}>
            <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-control px-1.5 text-ui text-ink hover:bg-hover max-lg:min-h-11">
              <input
                type="checkbox"
                aria-label={p.name}
                checked={chosen.includes(p.id)}
                onChange={(e) =>
                  setChosen((was) =>
                    e.target.checked ? [...was, p.id] : was.filter((id) => id !== p.id),
                  )
                }
                className="size-4 shrink-0 accent-ink"
              />
              <Avatar initials={avatarInitials(p)} photo={p.avatarId} />
              <span className="min-w-0 truncate">{p.name}</span>
              <span className="min-w-0 flex-1 truncate text-right text-meta text-muted">
                {workplaceOf(p)}
              </span>
            </label>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="px-1.5 py-2 text-ui text-muted">
            {words ? `Nobody called “${asked.trim()}”.` : 'No people yet.'}
          </li>
        )}
      </ul>
      {isTooMany && (
        <p role="alert" className="text-meta text-stop-t">
          A meeting has at most {MOST} people besides you.
        </p>
      )}
    </SetWindow>
  )
}
