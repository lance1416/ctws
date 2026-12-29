import type { CircleId, Gender, OrganisationId, PersonResponse } from '@ctws/contracts'
import { LUNAR_DAYS, LUNAR_MONTHS, splitName } from '@ctws/core'
import { MONTHS } from '../../../platform/time/dates'
import type { BirthdayDraft } from '../api'
import { byKind } from './channels'
import type { ChannelRow } from './channelRows'

type Alias = { key: number; name: string; label: string }

/** A role as the form holds it: an organisation picked (an id) or only named (to be added). */
export type Role = {
  key: number
  organisationId: OrganisationId | null
  organisationName: string
  title: string
  from: string | null
  to: string | null
}

/** Everything the form holds. */
export type PersonDraft = {
  givenName: string
  middleName: string
  familyName: string
  aliases: Alias[]
  roles: Role[]
  city: string
  cityKey: string | null
  /** The zone of the city they live in, when it is known. */
  cityZone: string | null
  hometown: string
  hometownKey: string | null
  /** Set by hand; otherwise the zone is the city's. */
  manualZone: string | null
  circleIds: CircleId[]
  gender: Gender | null
  note: string
  channels: ChannelRow[]
  birthday: BirthdayDraft | null
}

/** A row's key, apart from every other's, those a draft kept over a reload among them. */
export const nextKey = (rows: readonly { key: number }[]) =>
  Math.max(0, ...rows.map((r) => r.key)) + 1

export function draftOf(person: PersonResponse | null): PersonDraft {
  return {
    givenName: person?.givenName ?? '',
    middleName: person?.middleName ?? '',
    familyName: person?.familyName ?? '',
    aliases: (person?.aliases ?? []).map((a, i) => ({
      key: i + 1,
      name: a.name,
      label: a.label ?? '',
    })),
    roles: (person?.roles ?? []).map((r, i) => ({
      key: i + 1,
      organisationId: r.organisationId,
      organisationName: r.organisationName,
      title: r.title ?? '',
      from: r.from,
      to: r.to,
    })),
    city: person?.city ?? '',
    cityKey: person?.cityKey ?? null,
    cityZone: person?.timeZoneSource === 'city' ? person.timeZone : null,
    hometown: person?.hometown ?? '',
    hometownKey: person?.hometownKey ?? null,
    manualZone: person?.timeZoneSource === 'manual' ? person.timeZone : null,
    circleIds: person?.circleIds ?? [],
    gender: person?.gender ?? null,
    note: person?.note ?? '',
    channels: person ? byKind(person.channels) : [{ kind: 'email', value: '', label: null }],
    birthday: person?.birthday
      ? {
          calendar: person.birthday.calendar,
          year: person.birthday.year,
          month: person.birthday.month,
          day: person.birthday.day,
          leapMonth: person.birthday.leapMonth,
          hourBranch: person.birthday.hourBranch,
          remindLead: person.birthday.remindLead,
        }
      : null,
  }
}

/** A name typed as one string, in the form's three boxes. */
export function namedParts(
  name: string,
): Pick<PersonDraft, 'givenName' | 'middleName' | 'familyName'> {
  const parts = splitName(name)
  return {
    givenName: parts.givenName,
    middleName: parts.middleName ?? '',
    familyName: parts.familyName ?? '',
  }
}

/** What is wrong with a role, for the words under it, and with which box; null when it can be sent. */
export function roleProblem(r: Role): { box: 'Organisation' | 'To'; why: string } | null {
  const given = r.title.trim() !== '' || r.from !== null || r.to !== null
  if (given && !r.organisationId && r.organisationName.trim() === '')
    return { box: 'Organisation', why: 'Name the organisation.' }
  if (r.from && r.to && r.from > r.to) return { box: 'To', why: 'This role ends before it starts.' }
  return null
}

export const textOrNull = (v: string) => (v.trim() === '' ? null : v.trim())

/** The name's parts as typed; `givenName` is empty while only a family name is given. */
export const nameParts = (d: PersonDraft) => ({
  givenName: d.givenName.trim(),
  middleName: textOrNull(d.middleName),
  familyName: textOrNull(d.familyName),
})

/** Who the form says they are, as Create or Save sends it; the roles go as a list of their own. */
export function personBody(d: PersonDraft, channels: (rows: ChannelRow[]) => ChannelRow[]) {
  const parts = nameParts(d)
  return {
    // A family name alone is the name they go by.
    givenName: parts.givenName || (parts.familyName ?? ''),
    middleName: parts.givenName ? parts.middleName : null,
    familyName: parts.givenName ? parts.familyName : null,
    aliases: d.aliases
      .filter((a) => a.name.trim())
      .map((a) => ({ name: a.name.trim(), label: textOrNull(a.label) })),
    circleIds: d.circleIds,
    city: textOrNull(d.city),
    cityKey: textOrNull(d.city) ? d.cityKey : null,
    hometown: textOrNull(d.hometown),
    hometownKey: textOrNull(d.hometown) ? d.hometownKey : null,
    timeZone: d.manualZone,
    gender: d.gender,
    note: textOrNull(d.note),
    channels: channels(d.channels),
    birthday: d.birthday,
  }
}
export const TOGETHER = [
  ['city', 'cityKey'],
  ['hometown', 'hometownKey'],
] as const

/** The roles without what only the form needs, to compare them. */
export const rolesOf = (roles: readonly Role[]) => roles.map(({ key: _, ...r }) => r)
export const aliasesOf = (aliases: readonly Alias[]) => aliases.map(({ key: _, ...a }) => a)

export function birthdayText(b: BirthdayDraft | null): string {
  if (!b) return ''
  const day =
    b.calendar === 'lunar'
      ? `${b.leapMonth ? '闰' : ''}${LUNAR_MONTHS[b.month - 1]}${LUNAR_DAYS[b.day - 1]}`
      : `${MONTHS[b.month - 1]} ${b.day}`
  return b.year === null ? day : `${day}, ${b.year}`
}
