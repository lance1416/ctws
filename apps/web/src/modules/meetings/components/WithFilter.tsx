import { avatarInitials } from '@ctws/core'
import { useState } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { useComposing } from '../../../platform/keyboard/composition'
import { Avatar } from '../../../platform/ui/Avatar'
import { BlockFailed } from '../../../platform/ui/Block'
import { KIND_ICON, PLACE_ICON } from '../../../platform/ui/icons'
import { matches } from '../../../shell/layout'
import { FilterChoices, FilterPop } from '../../../shell/lists'
import { usePeople } from '../../people'

type Pick = { current: string | null; onPick: (id: string | null) => void }

/** The meetings' With filter: one person, found by name. */
export function WithFilter({ current, onPick }: Pick) {
  const chosen = usePeople().data?.find((p) => p.id === current)
  return (
    <FilterPop
      icon={KIND_ICON.person}
      name="With"
      value={current === null ? null : (chosen?.name ?? 'Someone')}
      onRemove={() => onPick(null)}
    >
      {(close) => (
        <PersonChoices
          current={current}
          onPick={(id) => {
            onPick(id)
            close()
          }}
        />
      )}
    </FilterPop>
  )
}

function PersonChoices({ current, onPick }: Pick) {
  const people = usePeople()
  const [typed, setTyped] = useState('')
  const composing = useComposing()
  const found = (people.data ?? []).filter(
    (p) => matches(p.name, typed) || p.aliases.some((a) => matches(a.name, typed)),
  )
  if (isUnread(people)) return <BlockFailed what="people" onRetry={() => void people.refetch()} />
  return (
    <>
      <label className="flex h-10 items-center gap-2 border-b border-line px-3 max-lg:h-11">
        <PLACE_ICON.search size={14} aria-hidden="true" className="shrink-0 text-muted" />
        <input
          autoFocus
          type="search"
          aria-label="Find a person"
          placeholder="Find a person"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          {...composing.bind}
          onKeyDown={(e) => {
            if (composing.composingNow(e) || e.key !== 'Enter') return
            e.preventDefault()
            if (typed.trim() && found[0]) onPick(found[0].id)
          }}
          data-bare
          className="h-full min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted"
        />
      </label>
      {people.data && found.length === 0 ? (
        <p className="px-3 py-2.5 text-ui text-muted">
          {typed.trim() ? `No person matches “${typed.trim()}”.` : 'No people yet'}
        </p>
      ) : (
        <FilterChoices
          current={current}
          choices={found.map((p) => ({
            value: p.id as string,
            label: p.name,
            mark: <Avatar initials={avatarInitials(p)} photo={p.avatarId} />,
          }))}
          onPick={onPick}
        />
      )}
    </>
  )
}
