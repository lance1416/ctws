import type { OrganisationResponse, UpdateOrganisationBody } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ComponentProps } from 'react'
import type { ValueInPlace } from '../../../platform/forms/useValueInPlace'
import { ValueBox } from '../../../platform/forms/ValueBox'
import { PlaceIcon, PlacesIcon, TypeIcon } from '../../../platform/ui/icons'
import {
  CityBox,
  type InCity,
  inWords,
  saidOf,
  textOrNone,
  useThingValue,
  type Values,
} from '../../../shell/thing'
import { organisationKeys, overviewQuery, patchOrganisation } from '../api'
import { safeHref, siteTyped, siteWords } from '../logic/website'

type Patch = Pick<UpdateOrganisationBody, 'name' | 'type' | 'website' | 'city' | 'cityKey'>

/** What an organisation's page says of it, each value changed there and saved at once, with Undo. */
export function useOrganisationValues(o: OrganisationResponse): {
  name: ValueInPlace<string>
  fields: ComponentProps<typeof Values>['fields']
} {
  const types = useQuery(overviewQuery()).data?.types.map((t) => t.type) ?? []
  const name = useOne(
    o,
    'name',
    o.name,
    (name) => ({ name }),
    () => 'Renamed',
  )
  const type = useOne(o, 'type', o.type, (type) => ({ type }), saidOf('Type'))
  const website = useOne(o, 'website', o.website, (website) => ({ website }), saidOf('Website'))
  const place = useOne<InCity>(
    o,
    'city',
    { city: o.city, cityKey: o.cityKey },
    (at) => at,
    (was, next) => saidOf('City')(was.city, next.city),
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
            start={type.start ?? ''}
            offers={types}
            placeholder="Company, Law firm, School"
            onSave={(typed, going) => type.save(textOrNone(typed), going)}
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
            start={website.start ? siteWords(website.start) : ''}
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
        box: (box) => <CityBox {...box} start={place.start} onSave={place.save} />,
      },
    ],
  }
}

function useOne<V>(
  o: OrganisationResponse,
  id: string,
  is: V,
  patch: (value: V) => Patch,
  says: (was: V, next: V) => string,
): ValueInPlace<V> {
  const qc = useQueryClient()
  return useThingValue<V>({
    thing: { type: 'organisation', id: o.id, title: o.name },
    id,
    is,
    says,
    send: async (next, init) => {
      const saved = await patchOrganisation(o.id, patch(next), init)
      qc.setQueryData<OrganisationResponse[]>(organisationKeys.list, (all) =>
        all?.map((x) => (x.id === saved.id ? saved : x)),
      )
    },
    awaits: [organisationKeys.list],
  })
}
