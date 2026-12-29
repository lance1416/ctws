import { idFrom, personId, type PersonId } from '@ctws/contracts'
import { avatarInitials } from '@ctws/core'
import { useState } from 'react'
import { Avatar } from '../../../platform/ui/Avatar'
import { CHIP, decision, label } from '../../../platform/ui/formStyles'
import { CloseIcon, NewIcon } from '../../../platform/ui/icons'
import { PickThing } from '../../../shell/search'
import { usePeople } from '../../people'

/** Who a new task is about, each a connection of it once it is made. */
export function TaskPeople({
  value,
  onChange,
}: {
  value: readonly PersonId[]
  onChange: (next: PersonId[]) => void
}) {
  const [picking, setPicking] = useState(false)
  const people = usePeople().data ?? []
  return (
    <div role="group" aria-label="People">
      <span aria-hidden="true" className={label}>
        People
      </span>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {value.map((id) => {
          const person = people.find((p) => p.id === id)
          if (!person) return null
          return (
            <span key={id} className={`${CHIP} h-8 pr-1 max-lg:h-11`}>
              <Avatar initials={avatarInitials(person)} photo={person.avatarId} />
              <span className="truncate">{person.name}</span>
              <button
                type="button"
                aria-label={`Remove ${person.name}`}
                onClick={() => onChange(value.filter((v) => v !== id))}
                className="inline-grid size-6 shrink-0 place-items-center rounded-small text-muted hover:text-ink max-lg:tap"
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            </span>
          )
        })}
        <button
          type="button"
          onClick={() => setPicking(true)}
          className={`${decision} gap-1.5 border-dashed border-line-strong`}
        >
          <NewIcon size={14} aria-hidden="true" />
          Add a person
        </button>
      </div>
      <p className="mt-1.5 text-meta text-muted">
        They show in Connections, on the task and on the person.
      </p>
      {picking && (
        <PickThing
          of={null}
          title="Add a person"
          only="person"
          leaveOut={value}
          busy={false}
          error={null}
          onPick={(thing) => {
            onChange([...value, idFrom(personId, thing.id)])
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}
