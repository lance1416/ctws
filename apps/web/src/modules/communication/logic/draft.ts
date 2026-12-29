import type {
  Channel,
  CommunicationThreadId,
  Direction,
  MeAs,
  ProjectId,
  UpdateCommunicationBody,
} from '@ctws/contracts'
import { toBody, type FormParty, type PartyRow } from './parties'

/** What the form holds while a message is written or edited. */
export type Draft = {
  direction: Direction
  channel: Channel
  parties: FormParty[]
  /** Words in a row's box that are nobody's yet. */
  typed: Partial<Record<PartyRow, string>>
  meAs: MeAs
  subject: string
  /** To the minute, as the day and time boxes hold it. */
  when: string
  body: string
  attachments: string[]
  /** The words in the box of a link being added; null while it is closed. */
  link: string | null
  projectId: ProjectId | null
  awaiting: boolean
  followUpOn: string | null
  /** Recorded into this thread, taken from the same-subject offer. */
  thread: { id: CommunicationThreadId; title: string } | null
  /** The offer was turned down for this subject. */
  notNow: string | null
}

const text = (v: string) => (v.trim() === '' ? null : v.trim())

/** Where you were on it, as it is sent: only a received email says, and To is the default. */
export const sentMeAs = (d: Pick<Draft, 'direction' | 'channel' | 'meAs'>): MeAs | null =>
  d.channel === 'email' && d.direction === 'received' && d.meAs !== 'to' ? d.meAs : null

/** A draft as the server takes it, but for when it happened. */
export function toFields(d: Draft) {
  const awaitingReply = d.direction === 'sent' && d.awaiting
  return {
    direction: d.direction,
    channel: d.channel,
    parties: d.parties.map(toBody),
    meAs: sentMeAs(d),
    subject: text(d.subject),
    body: text(d.body),
    attachments: d.attachments,
    projectId: d.projectId,
    awaitingReply,
    followUpOn: awaitingReply ? d.followUpOn : null,
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * What an edit sends: only what differs from `opened`, the form as it was filled in. The rest is
 * the server's to keep, so nothing another tab changed is put back, and a time read to the minute
 * does not lose its seconds. Empty when nothing changed.
 */
export function changedFields(
  d: Draft,
  opened: Draft,
  instantOf: (when: string) => string | null,
): Partial<UpdateCommunicationBody> {
  const was = toFields(opened)
  const patch: Partial<UpdateCommunicationBody> = Object.fromEntries(
    Object.entries(toFields(d)).filter(
      ([key, value]) => !same(value, was[key as keyof typeof was]),
    ),
  )
  // No longer waiting takes the day with it.
  if (patch.awaitingReply === false) delete patch.followUpOn
  const occurredAt = d.when === opened.when ? null : instantOf(d.when)
  return occurredAt ? { ...patch, occurredAt } : patch
}

/** Whether an edit touches what the roles depend on: only then must they be right. */
export const changesRoles = (d: Draft, opened: Draft) =>
  (['direction', 'channel', 'parties', 'meAs'] as const).some((key) => !same(d[key], opened[key]))

/** An edit put away and taken up again: what was changed in it, over the message as it is now. */
export function rebase(d: Draft, opened: Draft, current: Draft): Draft {
  const changed = Object.entries(d).filter(
    ([key, value]) => !same(value, opened[key as keyof Draft]),
  )
  return { ...current, ...Object.fromEntries(changed) }
}
