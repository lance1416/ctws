import { idFrom, personId, type ReadingItemResponse } from '@ctws/contracts'
import { useRef, useState } from 'react'
import { ChoiceBox } from '../../../platform/forms/ChoiceBox'
import type { InBox } from '../../../platform/forms/ValueBox'
import { PickThing } from '../../../shell/search'

type Recommender = ReadingItemResponse['recommendedBy']

const OTHER = 'other'

/** Who recommended it, while it is changed: found by name, or first asked whether to look or take away. */
export function RecommenderBox({
  item,
  value,
  onSave,
  ...box
}: InBox & {
  item: { id: string; title: string }
  value: Recommender
  onSave: (next: Recommender) => void
}) {
  // Who it was as this opened: a pick shows before the box is gone.
  const [had] = useState(value)
  const [picking, setPicking] = useState(had === null)
  // Said as it is chosen, before the menu says it is closed.
  const isToPick = useRef(false)
  if (picking || !had)
    return (
      <>
        <span className="px-2.5 text-ui text-ink">{had?.name ?? box.label}</span>
        <PickThing
          of={{ type: 'reading', id: item.id }}
          title={`Who recommended “${item.title}”?`}
          only="person"
          leaveOut={had ? [had.id] : []}
          busy={false}
          error={null}
          onPick={(thing) => {
            if (thing.type !== 'person') return
            onSave({
              id: idFrom(personId, thing.id),
              name: thing.title,
              initials: thing.initials,
              avatarId: thing.avatarId,
            })
            box.done(true)
          }}
          onClose={() => box.done(true)}
        />
      </>
    )
  return (
    <ChoiceBox<string | null>
      {...box}
      done={(refocus) => {
        if (isToPick.current) setPicking(true)
        else box.done(refocus)
      }}
      value={had.id}
      choices={[
        { value: had.id, label: had.name },
        { value: OTHER, label: 'Someone else…' },
        { value: null, label: 'Nobody' },
      ]}
      onSave={(next) => {
        if (next === OTHER) isToPick.current = true
        else onSave(null)
      }}
    />
  )
}
