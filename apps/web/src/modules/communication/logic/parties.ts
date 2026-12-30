import {
  emailAddress,
  type Channel,
  type Direction,
  type NamedParty,
  type OrganisationId,
  type Party,
  type PartyRole,
  type PersonId,
  type PersonResponse,
} from '@ctws/contracts'

/** One the form holds: named for its chip, with where it stood, and whether it was deleted since. */
export type FormParty =
  | {
      type: 'person'
      id: PersonId
      name: string
      role: PartyRole | null
      address: string | null
      deleted?: true
    }
  | {
      type: 'organisation'
      id: OrganisationId
      name: string
      role: PartyRole | null
      deleted?: true
    }
  | { type: 'address'; address: string; role: PartyRole | null }

/** A row of the form: a place on an email, or With on anything else. */
export type PartyRow = PartyRole | 'with'

/** An organisation that came along with a person: no role, a person beside it. */
export const isRelated = <P extends FormParty | NamedParty>(p: P, all: readonly P[]) =>
  p.type === 'organisation' && p.role === null && all.some((o) => o.type === 'person')

export function fromNamed(p: NamedParty): FormParty {
  if (p.type === 'address') return { type: 'address', address: p.address, role: p.role }
  const { name, role } = p
  const deleted = p.deleted ? { deleted: true as const } : {}
  return p.type === 'person'
    ? { type: 'person', id: p.id as PersonId, name, role, address: p.address, ...deleted }
    : { type: 'organisation', id: p.id as OrganisationId, name, role, ...deleted }
}

/** Those a new message can be to or from: not the ones deleted since. */
export const stillHere = <P extends FormParty | NamedParty>(parties: readonly P[]) =>
  parties.filter((p) => p.type === 'address' || !p.deleted)

/** As the message is written. */
export function toBody(p: FormParty): Party {
  if (p.type === 'person')
    return { type: 'person', id: p.id, role: p.role, ...(p.address ? { address: p.address } : {}) }
  if (p.type === 'organisation') return { type: 'organisation', id: p.id, role: p.role }
  return { type: 'address', address: p.address, role: p.role }
}

/**
 * The roles once the direction or channel changes: none off an email; on a sent one, To for
 * those with none and no From; on a received one, one From and no Bcc. A related organisation
 * keeps none.
 */
export function reRole(
  parties: readonly FormParty[],
  direction: Direction,
  channel: Channel,
): FormParty[] {
  if (channel !== 'email') return parties.map((p) => ({ ...p, role: null }))
  if (direction === 'sent')
    return parties.map((p) =>
      isRelated(p, parties)
        ? p
        : { ...p, role: p.role === null || p.role === 'from' ? 'to' : p.role },
    )
  const from = parties.findIndex((p) => p.role === 'from')
  const first =
    from >= 0
      ? from
      : parties.findIndex((p) => !isRelated(p, parties) && p.role !== 'cc' && p.role !== 'bcc')
  return parties.map((p, i) => {
    if (isRelated(p, parties)) return p
    if (i === first) return { ...p, role: 'from' }
    if (p.role === 'bcc' || p.role === 'cc') return { ...p, role: 'cc' }
    return { ...p, role: 'to' }
  })
}

/** Where each person works now comes along, once, with no role of its own. */
export function relatedOrgs(
  parties: readonly FormParty[],
  roles: readonly { organisationId: OrganisationId; organisationName: string; to: string | null }[],
): FormParty[] {
  const next = [...parties]
  for (const r of roles.filter((r) => r.to === null))
    if (!next.some((p) => p.type === 'organisation' && p.id === r.organisationId))
      next.push({
        type: 'organisation',
        id: r.organisationId,
        name: r.organisationName,
        role: null,
      })
  return next
}

type Known = {
  people: readonly PersonResponse[]
  organisations: readonly { id: OrganisationId; name: string }[]
}

/** One more on the message, once, with where they work now; an email has one From. */
export function withParty(
  parties: readonly FormParty[],
  p: FormParty,
  people: readonly PersonResponse[],
): FormParty[] {
  const kept = parties.filter((o) => !sameParty(o, p) && !(p.role === 'from' && o.role === 'from'))
  const roles = p.type === 'person' ? people.find((o) => o.id === p.id)?.roles : undefined
  return relatedOrgs([...kept, p], roles ?? [])
}

/** Who typed words are, when they leave no doubt: a whole address, or the full name of just one. */
function partyTyped(
  words: string,
  role: PartyRole | null,
  { people, organisations }: Known,
): FormParty | null {
  const said = words.trim().toLowerCase()
  const emails = (p: PersonResponse) =>
    p.channels.filter((c) => c.kind === 'email').map((c) => c.value)
  const person = (p: PersonResponse, address: string | null): FormParty => ({
    type: 'person',
    id: p.id,
    name: p.name,
    role,
    address: role ? address : null,
  })
  const has = (e: string) => e.toLowerCase() === said
  const holder = people.find((p) => emails(p).some(has))
  if (holder) return person(holder, emails(holder).find(has) ?? null)
  if (role && isFullAddress(words)) return { type: 'address', address: words.trim(), role }
  const named = [
    ...people
      .filter((p) => p.name.toLowerCase() === said)
      .map((p) => person(p, emails(p)[0] ?? null)),
    ...organisations
      .filter((o) => o.name.toLowerCase() === said)
      .map((o): FormParty => ({ type: 'organisation', id: o.id, name: o.name, role })),
  ]
  return named.length === 1 ? named[0]! : null
}

/** The rows a message of this direction and channel has. */
const partyRows = (direction: Direction, channel: Channel): readonly PartyRow[] =>
  channel !== 'email' ? ['with'] : direction === 'sent' ? ['to', 'cc', 'bcc'] : ['from', 'to', 'cc']

/** The words typed in rows a new direction or channel does not have go to its first row. */
export function reRow(
  typed: Partial<Record<PartyRow, string>>,
  direction: Direction,
  channel: Channel,
): Partial<Record<PartyRow, string>> {
  const rows = partyRows(direction, channel)
  const said = (at: readonly string[]) => at.filter((w) => w.trim() !== '')
  const homeless = Object.entries(typed)
    .filter(([row]) => !rows.includes(row as PartyRow))
    .map(([, words]) => words)
  if (homeless.length === 0) return typed
  const first = said([typed[rows[0]!] ?? '', ...homeless]).join(', ')
  return Object.fromEntries(
    rows.map((row, i) => [row, i === 0 ? first : (typed[row] ?? '')]).filter(([, w]) => w !== ''),
  )
}

/** Every row's typed words taken as who they are, or the first row whose words are no one's. */
export function settleTyped(
  typed: Partial<Record<PartyRow, string>>,
  parties: readonly FormParty[],
  known: Known,
): { parties: FormParty[]; unknown: { row: PartyRow; words: string } | null } {
  let next = [...parties]
  for (const [row, words] of Object.entries(typed) as [PartyRow, string][]) {
    if (words.trim() === '') continue
    const p = partyTyped(words, row === 'with' ? null : row, known)
    if (!p) return { parties: [...parties], unknown: { row, words: words.trim() } }
    next = withParty(next, p, known.people)
  }
  return { parties: next, unknown: null }
}

/** A whole address, as the box offers "Use as an address" for. */
export const isFullAddress = (typed: string) => emailAddress.safeParse(typed).success

/** The same one: a person or organisation by id, an address by itself, any case. */
export const sameParty = (a: FormParty, b: FormParty) =>
  a.type === b.type &&
  (a.type === 'address'
    ? a.address.toLowerCase() === (b as { address: string }).address.toLowerCase()
    : a.id === (b as { id: string }).id)

export const formPartyName = (p: FormParty) => (p.type === 'address' ? p.address : p.name)
