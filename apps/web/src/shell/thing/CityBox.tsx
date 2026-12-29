import type { City } from '@ctws/contracts'
import { useId, useState } from 'react'
import { useSaveOnce } from '../../platform/forms/useSaveOnce'
import type { InBox } from '../../platform/forms/ValueBox'
import { PickCity } from '../cities'
import { textOrNone } from './useThingValue'

export type InCity = { city: string | null; cityKey: string | null }

/** Typed again as it was, it is the city it was; another of the same name is another. */
const isSame = (next: InCity, was: InCity) =>
  textOrNone(next.city ?? '') === was.city &&
  (next.cityKey === was.cityKey || next.cityKey === null)

/** A city while it is written: one picked from the list, or a name saved as it is typed. */
export function CityBox({
  label,
  describedBy,
  done,
  start,
  onSave,
}: InBox & { start: InCity; onSave: (at: InCity, going?: boolean) => void }) {
  const id = useId()
  const [at, setAt] = useState(start)
  const finish = useSaveOnce({
    now: at,
    isSame,
    onSave: (to, going) => {
      const city = textOrNone(to.city ?? '')
      onSave({ city, cityKey: city && to.cityKey }, going)
    },
  })
  return (
    <PickCity
      id={id}
      label={label}
      value={at.city ?? ''}
      onChange={(city) => setAt((was) => ({ ...was, city }))}
      onPick={(c) => setAt((was) => ({ ...was, cityKey: c?.key ?? null }))}
      inPlace={{
        describedBy,
        onEnter: (picked: City | null) => {
          finish(picked ? { city: picked.label, cityKey: picked.key } : at)
          done(true)
        },
        onEscape: () => {
          finish(null)
          done(true)
        },
        onLeave: () => {
          finish(at)
          done(false)
        },
      }}
    />
  )
}
