import { type Channel, type Direction, otherPartyOf, type PartyRole } from '@ctws/contracts'

/** One a message was with, as it names them. */
type Named = { role?: PartyRole | null } & (
  { type: 'person' | 'organisation'; name: string } | { type: 'address'; address: string }
)

/** A person by their first name, a Chinese name whole; an organisation or an address whole. */
function shortName(p: Named): string {
  if (p.type === 'address') return p.address
  const name = p.name.trim()
  if (p.type === 'organisation' || /\p{Script=Han}/u.test(name)) return name
  return name.split(/\s+/)[0]!
}

/** With someone, and alone. */
const WITH: Record<Channel, readonly [string, string]> = {
  email: ['Email with', 'Email'],
  call: ['Call with', 'Call'],
  message: ['Message with', 'Message'],
  in_person: ['Met', 'In person'],
  other: ['With', 'Message'],
}

const said = ([together, alone]: readonly [string, string], party: Named | null) =>
  party ? `${together} ${shortName(party)}` : alone

/** Which way a message went, in the words of its channel: before its day, "I called Dec 29". */
export const messageWay = (channel: Channel, direction: Direction): string =>
  channel === 'in_person'
    ? 'Met'
    : channel === 'call'
      ? direction === 'sent'
        ? 'I called'
        : 'They called'
      : direction === 'sent'
        ? 'Sent'
        : 'Received'

/** What a message without a subject is called: what it was and who with, "Call with Lena". */
export const untitledMessage = (channel: Channel, party: Named | null): string =>
  said(WITH[channel], party)

/** What a thread without a title is called: as a message, but texts are many. */
export const untitledThread = (channel: Channel, party: Named | null): string =>
  said(channel === 'message' ? ['Messages with', 'Messages'] : WITH[channel], party)

/** A message's one name, wherever it is shown: its subject, else what it was and who with. */
export const messageName = (m: {
  subject: string | null
  channel: Channel
  direction: Direction
  parties: readonly Named[]
}): string => m.subject ?? untitledMessage(m.channel, otherPartyOf(m.direction, m.parties).party)
