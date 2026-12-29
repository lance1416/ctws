import type { City, OrganisationResponse, UpdateOrganisationBody } from '@ctws/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ComponentProps, useEffect, useId, useRef, useState } from 'react'
import { useValueInPlace, type ValueInPlace } from '../../../platform/forms/useValueInPlace'
import { type InBox, ValueBox } from '../../../platform/forms/ValueBox'
import { useLeaving } from '../../../platform/http/leaving'
import { PlaceIcon, PlacesIcon, TypeIcon } from '../../../platform/ui/icons'
import { useUndo } from '../../../platform/ui/undo'
import { PickCity } from '../../../shell/cities'
import type { Values } from '../../../shell/thing'
import { organisationKeys, overviewQuery, patchOrganisation } from '../api'
import { safeHref, siteTyped, siteWords } from '../logic/website'

type Fields = ComponentProps<typeof Values>['fields']
type Patch = Pick<UpdateOrganisationBody, 'name' | 'type' | 'website' | 'city' | 'cityKey'>
type InCity = { city: string | null; cityKey: string | null }

const text = (typed: string) => (typed.trim() === '' ? null : typed.trim())

/** What not saving a value left, its value in words. */
const inWords = <V,>(value: ValueInPlace<V>, say: (v: V) => string) =>
  value.notSaved && { ...value.notSaved, words: say(value.notSaved.words) }

/** What an organisation's page says of it, each value changed there and saved at once, with Undo. */
export function useOrganisationValues(o: OrganisationResponse): {
  name: ValueInPlace<string>
  fields: Fields
} {
  const types = useQuery(overviewQuery()).data?.types.map((t) => t.type) ?? []
  const name = useOne(
    o,
    'name',
    o.name,
    (name) => ({ name }),
    () => 'Renamed',
  )
  const type = useOne(o, 'type', o.type, (type) => ({ type }), said('Type'))
  const website = useOne(o, 'website', o.website, (website) => ({ website }), said('Website'))
  const place = useOne<InCity>(
    o,
    'city',
    { city: o.city, cityKey: o.cityKey },
    (at) => at,
    (was, next) => said('City')(was.city, next.city),
  )
  return {
    name,
    fields: [
      {
        id: 'type',
        label: 'Type',
        icon: TypeIcon,
        says: type.shown,
        saving: type.saving,
        notSaved: inWords(type, (v) => v ?? 'no type'),
        box: (box) => (
          <ValueBox
            {...box}
            start={type.shown ?? ''}
            offers={types}
            placeholder="Company, Law firm, School"
            onSave={(typed, going) => type.save(text(typed), going)}
          />
        ),
      },
      {
        id: 'website',
        label: 'Website',
        icon: PlaceIcon,
        says: website.shown && siteWords(website.shown),
        href: website.shown && safeHref(website.shown),
        saving: website.saving,
        notSaved: inWords(website, (v) => (v ? siteWords(v) : 'no website')),
        box: (box) => (
          <ValueBox
            {...box}
            start={website.shown ? siteWords(website.shown) : ''}
            inputMode="url"
            placeholder="example.com"
            onSave={(typed, going) => website.save(siteTyped(typed), going)}
          />
        ),
      },
      {
        id: 'city',
        label: 'City',
        icon: PlacesIcon,
        says: place.shown.city,
        saving: place.saving,
        notSaved: inWords(place, (v) => v.city ?? 'no city'),
        box: (box) => <CityBox {...box} start={place.shown} onSave={place.save} />,
      },
    ],
  }
}

/** "Website added", "Website changed", "Website removed". */
const said = (label: string) => (was: string | null, next: string | null) =>
  `${label} ${next === null ? 'removed' : was === null ? 'added' : 'changed'}`

function useOne<V>(
  o: OrganisationResponse,
  id: string,
  is: V,
  patch: (value: V) => Patch,
  says: (was: V, next: V) => string,
): ValueInPlace<V> {
  const qc = useQueryClient()
  const say = useUndo()
  const send = async (body: Patch, going: boolean) => {
    const saved = await patchOrganisation(o.id, body, going ? { keepalive: true } : {})
    qc.setQueryData<OrganisationResponse[]>(organisationKeys.list, (all) =>
      all?.map((x) => (x.id === saved.id ? saved : x)),
    )
  }
  const meta = { changes: ['organisation' as const], awaits: [organisationKeys.list] }
  const takeBack = useMutation({
    mutationFn: (body: Patch) => send(body, false),
    meta: { changes: ['organisation'], awaits: [organisationKeys.list], ownsError: true },
  })
  return useValueInPlace<V>({
    key: `organisation:${o.id}:${id}`,
    name: o.name,
    is,
    write: async (next, going) => {
      await send(patch(next), going)
      say.offer({ said: says(is, next), undo: () => takeBack.mutateAsync(patch(is)) })
    },
    meta,
  })
}

/** Its city while it is written: one picked from the list, or a name saved as it is typed. */
function CityBox({
  label,
  describedBy,
  done,
  start,
  onSave,
}: InBox & { start: InCity; onSave: (at: InCity, going?: boolean) => void }) {
  const id = useId()
  const [at, setAt] = useState({ city: start.city ?? '', cityKey: start.cityKey })
  // Once: leaving the box after Enter, or its going from the page, is not a second save.
  const left = useRef(false)
  const save = (to: { city: string; cityKey: string | null }, going = false) => {
    if (left.current || to.city.trim() === (start.city ?? '')) return
    left.current = true
    const city = text(to.city)
    onSave({ city, cityKey: city && to.cityKey }, going)
  }
  const leaving = useRef(() => {})
  leaving.current = () => save(at)
  useEffect(() => () => leaving.current(), [])
  useLeaving((going) => {
    if (going) save(at, true)
  })
  return (
    <PickCity
      id={id}
      label={label}
      value={at.city}
      onChange={(city) => setAt((was) => ({ ...was, city }))}
      onPick={(c) => setAt((was) => ({ ...was, cityKey: c?.key ?? null }))}
      inPlace={{
        describedBy,
        onEnter: (picked: City | null) => {
          save(picked ? { city: picked.label, cityKey: picked.key } : at)
          done(true)
        },
        onEscape: () => {
          left.current = true
          done(true)
        },
        onLeave: () => {
          save(at)
          done(false)
        },
      }}
    />
  )
}
