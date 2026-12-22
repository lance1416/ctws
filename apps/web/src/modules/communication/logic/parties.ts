import {
  emailAddress,
  type Channel,
  type Direction,
  type NamedParty,
  type OrganisationId,
  type Party,
  type PartyRole,
  type PersonId,
} from '@ctws/contracts'

/** One the form holds: named for its chip, with where it stood. */
export type FormParty =
  | { type: 'person'; id: PersonId; name: string; role: PartyRole | null; address: string | null }
  | { type: 'organisation'; id: OrganisationId; name: string; role: PartyRole | null }
  | { type: 'address'; address: string; role: PartyRole | null }

/** An organisation that came along with a person: no role, a person beside it. */
export const isRelated = (p: FormParty, all: readonly FormParty[]) =>
  p.type === 'organisation' && p.role === null && all.some((o) => o.type === 'person')

export function fromNamed(p: NamedParty): FormParty {
  if (p.type === 'person')
    return { type: 'person', id: p.id as PersonId, name: p.name, role: p.role, address: p.address }
  if (p.type === 'organisation')
    return { type: 'organisation', id: p.id as OrganisationId, name: p.name, role: p.role }
  return { type: 'address', address: p.address, role: p.role }
}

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

/** A whole address, as the box offers "Use as an address" for. */
export const isFullAddress = (typed: string) => emailAddress.safeParse(typed).success

/** The same one: a person or organisation by id, an address by itself, any case. */
export const sameParty = (a: FormParty, b: FormParty) =>
  a.type === b.type &&
  (a.type === 'address'
    ? a.address.toLowerCase() === (b as { address: string }).address.toLowerCase()
    : a.id === (b as { id: string }).id)

export const formPartyName = (p: FormParty) => (p.type === 'address' ? p.address : p.name)
