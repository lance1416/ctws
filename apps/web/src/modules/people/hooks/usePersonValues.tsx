import type {
  CircleId,
  Gender,
  OrganisationId,
  PersonAlias,
  PersonChannel,
  PersonResponse,
  TouchEvery,
} from '@ctws/contracts'
import { displayName, splitName, workplaceOf } from '@ctws/core'
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ComponentProps } from 'react'
import { ChoiceBox } from '../../../platform/forms/ChoiceBox'
import type { ValueInPlace } from '../../../platform/forms/useValueInPlace'
import type { CallOptions } from '../../../platform/http/api'
import { dueLine, shortDay, weekdayDay, weekdayOf } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { BlockFailed } from '../../../platform/ui/Block'
import { LINK } from '../../../platform/ui/buttonStyles'
import {
  CakeIcon,
  CirclesIcon,
  ContactIcon,
  KeepInTouchIcon,
  KIND_ICON,
  PlacesIcon,
  REACH_ICON,
  TimeZoneIcon,
} from '../../../platform/ui/icons'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { ThingName } from '../../../shell/inspector'
import {
  CityBox,
  type InCity,
  inWords,
  saidOf,
  useThingValue,
  type Values,
} from '../../../shell/thing'
import {
  type BirthdayDraft,
  circlesQuery,
  changeChannel,
  changeRole,
  createOrganisation,
  organisationSearchQuery,
  patchPerson,
  peopleKeys,
  personTouchQuery,
} from '../api'
import {
  BirthdayWindow,
  CirclesWindow,
  JobWindow,
  OtherNamesWindow,
  type Way,
  WayWindow,
  ZoneInPlace,
} from '../components/PersonWindows'
import { byKind, channelHref, channelLabel, channelName } from '../logic/channels'
import { heldWords, type Job, jobsOf } from '../logic/jobs'
import { added, changed, type Listed, listSaid, reversed, saidAt } from '../logic/lists'
import { GENDER_CHOICES, LEAD_LABELS } from '../logic/labels'
import { theirTime } from '../logic/localTime'
import { birthdayText, draftOf } from '../logic/personForm'
import { cityAndCountry } from '../logic/places'
import { EVERY, rhythmChoices } from '../logic/rhythm'
import { usePhone } from './usePhone'

type Field = ComponentProps<typeof Values>['fields'][number]
type NameParts = Pick<PersonResponse, 'givenName' | 'middleName' | 'familyName'>

/** Their name as one line, and as its three parts, which one line is split into. */
export function usePersonName(p: PersonResponse): {
  name: ValueInPlace<string>
  parts: ValueInPlace<NameParts>
} {
  const { givenName, middleName, familyName } = p
  const parts = useOne<NameParts>(
    p,
    'name',
    { givenName, middleName, familyName },
    (next, how) => patchPerson(p.id, next, how),
    () => 'Renamed',
  )
  const inOne = (v: NameParts) => displayName(v)
  return {
    parts,
    name: {
      shown: inOne(parts.shown),
      saving: parts.saving,
      save: (typed, going) => {
        // As it was, its parts stay as they were given.
        if (typed.trim() === inOne(parts.shown)) return
        const { givenName, middleName, familyName } = splitName(typed)
        parts.save({ givenName, middleName, familyName }, going)
      },
      notSaved: inWords(parts, inOne),
    },
  }
}

/** What a person's page says of them, each value changed there and saved at once, with Undo. */
export function usePersonValues(p: PersonResponse): Field[] {
  const qc = useQueryClient()
  const now = useNow()
  const mine = useTimeZone()
  const today = useAccountToday()
  const phone = usePhone()
  const region = phone?.currentRegion()
  const allCircles = useQuery(circlesQuery()).data ?? []
  const touch = useQuery(personTouchQuery(p.id))

  const ways = useOne<Listed<Way>>(
    p,
    'channels',
    {
      items: p.channels.map(({ id, kind, value, label }) => ({
        id,
        kind,
        value,
        label: label ?? null,
      })),
      change: null,
    },
    (next, how, undone) =>
      changeChannel(p.id, undone ? reversed(undone.change!) : next.change!, how),
    listSaid((c) => channelName(c.kind, c.label)),
  )
  const jobs = useOne<Listed<Job>>(
    p,
    'jobs',
    { items: jobsOf(p), change: null },
    async (next, how, undone) => {
      const change = undone ? reversed(undone.change!) : next.change!
      const { id, organisationId, organisationName, title, from, to, isNew } = change.item
      const at =
        isNew && change.do !== 'remove'
          ? await named(qc, organisationId, organisationName)
          : organisationId
      const item = { id, organisationId: at, title, from, to }
      return changeRole(
        p.id,
        change.do === 'set' ? { do: 'set', item, was: item } : { ...change, item },
        how,
      )
    },
    listSaid(() => 'Job'),
  )
  const circles = useOne<CircleId[]>(
    p,
    'circles',
    p.circleIds,
    (circleIds, how) => patchPerson(p.id, { circleIds }, how),
    () => 'Circles changed',
  )
  const every = useOne<TouchEvery | null>(
    p,
    'touch-every',
    p.touchEvery,
    (touchEvery, how) => patchPerson(p.id, { touchEvery }, how),
    () => 'Keep in touch changed',
  )
  const birthday = useOne<BirthdayDraft | null>(
    p,
    'birthday',
    draftOf(p).birthday,
    (next, how) => patchPerson(p.id, { birthday: next }, how),
    (was, next) => saidOf('Birthday')(was && birthdayText(was), next && birthdayText(next)),
  )
  const city = useOne<InCity>(
    p,
    'city',
    { city: p.city, cityKey: p.cityKey },
    (at, how) => patchPerson(p.id, at, how),
    (was, next) => saidOf('Lives in')(was.city, next.city),
  )
  const hometown = useOne<InCity>(
    p,
    'hometown',
    { city: p.hometown, cityKey: p.hometownKey },
    (at, how) => patchPerson(p.id, { hometown: at.city, hometownKey: at.cityKey }, how),
    (was, next) => saidOf('Hometown')(was.city, next.city),
  )
  const zone = useOne<string | null>(
    p,
    'time-zone',
    p.timeZoneSource === 'manual' ? p.timeZone : null,
    (timeZone, how) => patchPerson(p.id, { timeZone }, how),
    saidOf('Time zone'),
  )
  const others = useOne<PersonAlias[]>(
    p,
    'aliases',
    p.aliases,
    (aliases, how) => patchPerson(p.id, { aliases }, how),
    () => 'Other names changed',
  )
  const gender = useOne<Gender | null>(
    p,
    'gender',
    p.gender,
    (next, how) => patchPerson(p.id, { gender: next }, how),
    saidOf('Gender'),
  )

  const wayWords = (c: PersonChannel) =>
    channelLabel(c.kind, c.value, phone ? (v) => phone.formatPhone(v, region) : undefined)
  const jobWords = (j: Job) => [j.title, j.organisationName].filter(Boolean).join(', ')

  // By kind, email first, as written within a kind.
  const wayFields = byKind(ways.shown.items).map((c): Field => {
    const says = wayWords(c)
    return {
      id: `way-${c.id}`,
      label: channelName(c.kind, c.label),
      icon: REACH_ICON[c.kind],
      says,
      shows: (
        <a
          href={channelHref(c.kind, c.value)}
          data-channel={c.kind}
          title={c.value}
          {...(c.kind === 'url' ? { target: '_blank', rel: 'noreferrer' } : {})}
          className={`min-w-0 wrap-anywhere max-lg:tap ${LINK} ${c.kind === 'phone' ? 'font-mono' : ''}`}
        >
          {says}
        </a>
      ),
      ...saidAt(ways, c.id, wayWords),
      box: (box) => (
        <WayWindow
          box={box}
          says={says}
          way={c}
          person={p.id}
          onSave={(next) => ways.save(changed(ways.shown.items, c, next))}
        />
      ),
    }
  })
  const jobField = (j: Job): Field => {
    const held = heldWords(j)
    return {
      id: `job-${j.id}`,
      label: j.to === null ? 'Works at' : 'Worked at',
      icon: KIND_ICON.organisation,
      says: [jobWords(j), held].filter(Boolean).join(', '),
      shows: (
        <span className="flex min-w-0 flex-col wrap-anywhere">
          <span>
            <ThingName type="organisation" id={j.organisationId}>
              {j.organisationName}
            </ThingName>
          </span>
          {j.title && <span>{j.title}</span>}
          {held && <span className="text-meta text-muted">{held}</span>}
        </span>
      ),
      ...saidAt(jobs, j.id, jobWords),
      box: (box) => (
        <JobWindow
          box={box}
          says={jobWords(j)}
          job={j}
          onSave={(next) => jobs.save(changed(jobs.shown.items, j, next))}
        />
      ),
    }
  }
  const isNow = (j: Job) => j.to === null
  // Written on them before there were jobs: a name, with no page of its own.
  const typed = jobs.shown.items.length === 0 ? workplaceOf(p) : null

  const inCircles = allCircles.filter((c) => circles.shown.includes(c.id))
  const { fromCircles = null, dueOn = null } = touch.data ?? {}
  const rhythm = rhythmChoices(every.shown, fromCircles?.every ?? null)
  const b = birthday.shown === null ? null : p.birthday
  const theirZone = zone.shown ?? (p.timeZoneSource === 'city' ? p.timeZone : null)
  const cityWords = (at: InCity) => at.city && cityAndCountry(at.city)

  const cityField = (
    id: string,
    label: string,
    value: ValueInPlace<InCity>,
    none: string,
  ): Field => ({
    id,
    label,
    icon: PlacesIcon,
    says: cityWords(value.shown),
    saving: value.saving,
    notSaved: inWords(value, (v) => cityWords(v) ?? none),
    box: (box) => <CityBox {...box} start={value.shown} onSave={value.save} />,
  })

  return [
    ...wayFields,
    ...jobs.shown.items.filter(isNow).map(jobField),
    ...jobs.shown.items.filter((j) => !isNow(j)).map(jobField),
    {
      id: 'circles',
      label: 'Circles',
      icon: CirclesIcon,
      says: circles.shown.length > 0 ? inCircles.map((c) => c.name).join(', ') : null,
      saving: circles.saving,
      notSaved: inWords(
        circles,
        (ids) =>
          allCircles
            .filter((c) => ids.includes(c.id))
            .map((c) => c.name)
            .join(', ') || 'no circles',
      ),
      box: (box) => (
        <CirclesWindow
          box={box}
          says={inCircles.map((c) => c.name).join(', ') || null}
          start={circles.shown}
          onSave={circles.save}
        />
      ),
    },
    {
      id: 'touch-every',
      label: 'Keep in touch',
      icon: KeepInTouchIcon,
      says: touch.data ? rhythm.said : touch.isError ? 'Couldn’t load it' : '…',
      under: [
        ...(every.shown === null && fromCircles ? [`From ${fromCircles.name}`] : []),
        ...(dueOn === null
          ? []
          : [dueOn <= today ? dueLine(dueOn, today) : `Next ${weekdayDay(dueOn, today)}`]),
      ],
      saving: every.saving,
      notSaved: inWords(every, (v) => (v === null ? 'as the circles' : EVERY[v])),
      box: (box) =>
        touch.data ? (
          <ChoiceBox
            {...box}
            value={rhythm.value}
            choices={rhythm.choices}
            onSave={(next) => every.save(next)}
          />
        ) : (
          <BlockFailed what="days to keep in touch" onRetry={() => void touch.refetch()} />
        ),
    },
    {
      id: 'birthday',
      label: 'Birthday',
      icon: CakeIcon,
      says: birthday.shown && birthdayText(birthday.shown),
      under: b
        ? [
            whenWords(b.next, today),
            b.next.turns === null ? 'Year not known' : `Turns ${b.next.turns}`,
            LEAD_LABELS[b.remindLead],
          ]
        : [],
      saving: birthday.saving,
      notSaved: inWords(birthday, (v) => (v ? birthdayText(v) : 'no birthday')),
      box: (box) => (
        <BirthdayWindow
          box={box}
          says={birthday.shown && birthdayText(birthday.shown)}
          start={birthday.shown}
          onSave={birthday.save}
        />
      ),
    },
    cityField('city', 'Lives in', city, 'no city'),
    cityField('hometown', 'Hometown', hometown, 'no hometown'),
    {
      id: 'way-new',
      label: 'Phone, email or link',
      icon: ContactIcon,
      says: null,
      ...saidAt(ways, null, wayWords),
      box: (box) => (
        <WayWindow
          box={box}
          says={null}
          way={null}
          person={p.id}
          onSave={(next) => next && ways.save(added(ways.shown.items, next))}
        />
      ),
    },
    {
      id: 'job-new',
      label: jobs.shown.items.length > 0 ? 'Another job' : 'Works at',
      icon: KIND_ICON.organisation,
      says: typed,
      ...saidAt(jobs, null, jobWords),
      box: (box) => (
        <JobWindow
          box={box}
          says={typed}
          job={null}
          named={typed ?? ''}
          onSave={(next) => next && jobs.save(added(jobs.shown.items, next))}
        />
      ),
    },
    {
      id: 'time-zone',
      label: 'Time zone',
      icon: TimeZoneIcon,
      says: theirZone && theirTime(now, theirZone, mine),
      under: theirZone ? [theirZone, ...(zone.shown === null ? ['From Lives in'] : [])] : [],
      saving: zone.saving,
      notSaved: inWords(zone, (v) => v ?? 'from Lives in'),
      box: (box) => <ZoneInPlace box={box} zone={theirZone} onSave={zone.save} />,
    },
    {
      id: 'aliases',
      label: 'Other names',
      icon: KIND_ICON.person,
      says: aliasWords(others.shown),
      saving: others.saving,
      notSaved: inWords(others, (v) => aliasWords(v) ?? 'no other names'),
      box: (box) => (
        <OtherNamesWindow
          box={box}
          says={aliasWords(others.shown)}
          start={others.shown}
          onSave={others.save}
        />
      ),
    },
    {
      id: 'gender',
      label: 'Gender',
      icon: KIND_ICON.person,
      says: gender.shown && genderWords(gender.shown),
      saving: gender.saving,
      notSaved: inWords(gender, (v) => (v ? genderWords(v) : 'not set')),
      box: (box) => (
        <ChoiceBox {...box} value={gender.shown} choices={GENDER_CHOICES} onSave={gender.save} />
      ),
    },
  ]
}

/** The organisation of that name, or a new one with this id. */
async function named(qc: QueryClient, id: OrganisationId, name: string): Promise<OrganisationId> {
  const found = await qc.fetchQuery(organisationSearchQuery(name))
  const had = found.find((o) => o.name.toLowerCase() === name.toLowerCase())
  return had ? had.id : createOrganisation(id, name)
}

/** "Today", "Tomorrow", "Wed, Jan 3, in 5 days". */
function whenWords({ day, inDays }: { day: string; inDays: number }, today: string): string {
  if (inDays === 0) return 'Today'
  if (inDays === 1) return 'Tomorrow'
  return `${weekdayOf(day)}, ${shortDay(day, today)}, in ${inDays} days`
}

const genderWords = (g: Gender) => GENDER_CHOICES.find((c) => c.value === g)!.label

/** "Jo, Nana (Family)"; null for none. */
const aliasWords = (all: readonly PersonAlias[]) =>
  all.map((a) => (a.label ? `${a.name} (${a.label})` : a.name)).join(', ') || null

function useOne<V>(
  p: PersonResponse,
  id: string,
  is: V,
  send: (value: V, how: CallOptions, undone?: V) => Promise<PersonResponse>,
  says: (was: V, next: V) => string,
): ValueInPlace<V> {
  const qc = useQueryClient()
  return useThingValue<V>({
    thing: { type: 'person', id: p.id, title: p.name },
    id,
    is,
    says,
    send: async (next, init, undone) => {
      const saved = await send(next, init, undone)
      qc.setQueryData<PersonResponse[]>(peopleKeys.list, (all) =>
        all?.map((x) => (x.id === saved.id ? saved : x)),
      )
    },
    changes: ['organisation'],
    awaits: [peopleKeys.list, peopleKeys.touch],
  })
}
