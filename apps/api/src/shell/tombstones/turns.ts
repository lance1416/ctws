import type { SQL } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import type { Changing } from '../deletions/keep'

/** A person or an organisation, as a party of messages. */
type Party = { type: 'person' | 'organisation'; id: string }

/** The messages that name it, for a `where` on their `id`. */
export const messagesWith = ({ type, id }: Party): SQL => sql`
  (select communication_id from communication_parties
   where party_type = ${type} and party_id = ${id})`

/**
 * What `leaveMessages` takes from the messages that are nobody's turn once this one is gone, for
 * the copy of its delete: the turn comes back with it.
 */
export function turnsLeft(of: Party): Changing {
  return {
    table: 'communications',
    where: sql`t.id in ${messagesWith(of)}
      and (t.awaiting_reply or t.turn is distinct from 'nobody')
      and not exists (
        select 1 from communication_parties p
        where p.communication_id = t.id
          and not (p.party_type = ${of.type} and p.party_id is not distinct from ${of.id})
          and not exists (
            select 1 from tombstones d
            where d.object_type = p.party_type and d.object_id = p.party_id))`,
    now: { awaiting_reply: false, follow_up_on: null, turn: 'nobody', turn_on: null },
    edited: true,
  }
}
