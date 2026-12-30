import {
  CHANNELS,
  type Channel,
  type CommunicationId,
  type CommunicationThreadId,
  DIRECTIONS,
  type Direction,
  ME_AS,
  type MeAs,
  PARTY_ROLES,
  type PartyRole,
  type ProjectId,
  type Turn,
  TURNS,
  type WorkspaceId,
} from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { inList } from '../../platform/db/sql'
import { workspaceKeys } from '../../shell/auth'
import { projectKeys } from '../../shell/projects'

/**
 * A subject as threads are compared by it: without "Re:" and "Fwd:", trimmed, whatever the case.
 * The indexes below hold this expression, so a query must use it as written to use them.
 */
export const subjectKey = (subject: AnyPgColumn | SQL): SQL =>
  sql`lower(regexp_replace(regexp_replace(${subject},
    ${sql.raw(String.raw`'^(\s*(re|fwd|fw)\s*[:：])+'`)}, '', 'i'),
    ${sql.raw(String.raw`'^\s+|\s+$'`)}, '', 'g'))`

/** Messages that belong together, joined by hand. One with no message left is deleted. */
export const communicationThreads = pgTable(
  'communication_threads',
  {
    id: uuid('id').$type<CommunicationThreadId>().primaryKey(),
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaceKeys.id, { onDelete: 'cascade' }),
    /** Null shows the first message's subject. */
    title: text('title'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('communication_threads_workspace_id_unique').on(t.workspaceId, t.id),
    index('communication_threads_title_idx').on(t.workspaceId, subjectKey(t.title)),
  ],
)

/** One message logged by hand. Deleted outright: its tombstone is what remains. */
export const communications = pgTable(
  'communications',
  {
    id: uuid('id').$type<CommunicationId>().primaryKey(),
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaceKeys.id, { onDelete: 'cascade' }),
    threadId: uuid('thread_id').$type<CommunicationThreadId>().notNull(),
    direction: text('direction').$type<Direction>().notNull(),
    channel: text('channel').$type<Channel>().notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    subject: text('subject'),
    body: text('body'),
    projectId: uuid('project_id').$type<ProjectId>(),
    /** Links attached, as given. */
    attachments: jsonb('attachments').$type<string[]>().notNull().default([]),
    /** A sent one may ask to wait by a day; its thread waits while it is the last message. */
    awaitingReply: boolean('awaiting_reply').notNull().default(false),
    followUpOn: date('follow_up_on'),
    /** Any other turn than a sent one waiting, and its day; null when nothing was said. */
    turn: text('turn').$type<Turn>(),
    turnOn: date('turn_on'),
    /** Where I stood on a received email; null reads as To. */
    meAs: text('me_as').$type<MeAs>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Read backward for "newest first": (occurred_at desc, id desc), as the lists order.
    index('communications_workspace_occurred_idx').on(t.workspaceId, t.occurredAt, t.id),
    index('communications_subject_idx').on(t.workspaceId, subjectKey(t.subject)),
    index('communications_thread_idx').on(t.threadId, t.occurredAt, t.id),
    index('communications_awaiting_idx')
      .on(t.workspaceId, t.followUpOn)
      .where(sql`${t.awaitingReply}`),
    index('communications_turn_idx')
      .on(t.workspaceId, t.turnOn)
      .where(sql`${t.turn} is not null`),
    check('communications_turn_check', inList(t.turn, TURNS)),
    check(
      'communications_turn_on_check',
      sql`${t.turnOn} is null or (${t.turn} is not null and ${t.turn} in ('them', 'me'))`,
    ),
    check('communications_direction_check', inList(t.direction, DIRECTIONS)),
    check('communications_channel_check', inList(t.channel, CHANNELS)),
    check('communications_me_as_check', inList(t.meAs, ME_AS)),
    check('communications_awaiting_check', sql`not ${t.awaitingReply} or ${t.direction} = 'sent'`),
    foreignKey({
      name: 'communications_thread_fk',
      columns: [t.workspaceId, t.threadId],
      foreignColumns: [communicationThreads.workspaceId, communicationThreads.id],
    }),
    foreignKey({
      name: 'communications_project_fk',
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projectKeys.workspaceId, projectKeys.id],
    }).onDelete('set null'),
  ],
)

export type Communication = typeof communications.$inferSelect

/**
 * Who a message was with: people and organisations, named by type and id with no foreign key,
 * and addresses that are not in CTWS.
 */
export const communicationParties = pgTable(
  'communication_parties',
  {
    communicationId: uuid('communication_id')
      .$type<CommunicationId>()
      .notNull()
      .references(() => communications.id, { onDelete: 'cascade' }),
    /** The order they were recorded in. */
    position: smallint('position').notNull(),
    partyType: text('party_type').$type<'person' | 'organisation' | 'address'>().notNull(),
    partyId: uuid('party_id'),
    /** An address party's address, or the one of a person's that was used. */
    address: text('address'),
    /** An address party's name, when one was given. */
    label: text('label'),
    role: text('role').$type<PartyRole>(),
    /** The role it had as an email, kept while the message is not one, and said nowhere. */
    keptRole: text('kept_role').$type<PartyRole>(),
  },
  (t) => [
    primaryKey({ columns: [t.communicationId, t.position] }),
    uniqueIndex('communication_parties_one_idx')
      .on(t.communicationId, t.partyType, t.partyId)
      .where(sql`${t.partyId} is not null`),
    uniqueIndex('communication_parties_address_one_idx')
      .on(t.communicationId, sql`lower(${t.address})`)
      .where(sql`${t.partyType} = 'address'`),
    uniqueIndex('communication_parties_from_idx')
      .on(t.communicationId)
      .where(sql`${t.role} = 'from'`),
    index('communication_parties_party_idx').on(t.partyType, t.partyId),
    index('communication_parties_address_idx')
      .on(sql`lower(${t.address})`)
      .where(sql`${t.address} is not null`),
    check(
      'communication_parties_type_check',
      inList(t.partyType, ['person', 'organisation', 'address']),
    ),
    check('communication_parties_role_check', inList(t.role, PARTY_ROLES)),
    check(
      'communication_parties_named_check',
      sql`case when ${t.partyType} = 'address'
        then ${t.partyId} is null and ${t.address} is not null
        else ${t.partyId} is not null end`,
    ),
  ],
)
