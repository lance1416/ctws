import {
  projectColors,
  ROLES,
  TEAM_ROLES,
  THEMES,
  WORKSPACE_KINDS,
  type FileId,
  type ProjectColor,
  type Role,
  type TeamRole,
  type Theme,
  type UserId,
  type WorkspaceId,
  type WorkspaceKind,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { inList } from '../../platform/db/sql'
import { files } from '../files/tables'
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const users = pgTable(
  'users',
  {
    id: uuid('id').$type<UserId>().primaryKey(),
    email: text('email').notNull(),
    // The account's own name, in a person's three parts; all empty until it is given one.
    givenName: text('given_name'),
    middleName: text('middle_name'),
    familyName: text('family_name'),
    // Stored lowered, so a plain unique index is the case-insensitive one.
    username: text('username'),
    // The account's own photo; gone with the file, which only a sweep removes.
    avatarId: uuid('avatar_id')
      .$type<FileId>()
      .references(() => files.id, { onDelete: 'set null' }),
    passwordHash: text('password_hash').notNull(),
    // IANA zone; every day boundary in the app is decided in it.
    timezone: text('timezone').notNull(),
    // Instance role, not a workspace role.
    role: text('role').$type<Role>().notNull().default('member'),
    // Set means the account cannot sign in; its data stays.
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    // When the password was last changed; null for the one set at sign-up.
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
    // Single-key shortcuts on: off, only keys with Ctrl or Alt act. Kept with the
    // account, so it stays off on another computer.
    singleKeyShortcuts: boolean('single_key_shortcuts').notNull().default(true),
    /** The editor takes vim's keys: off unless the account turns it on. */
    vimKeys: boolean('vim_keys').notNull().default(false),
    /** A note's outline is shown beside it; the same on every note and screen. */
    outlineShown: boolean('outline_shown').notNull().default(true),
    /** A note runs the full width, or stops at a readable length. */
    readableLines: boolean('readable_lines').notNull().default(false),
    /** A note is shown as its Markdown source, not drawn. */
    sourceView: boolean('source_view').notNull().default(false),
    /** Null until chosen: a device then shows its own last choice, or the system's. */
    theme: text('theme').$type<Theme>(),
    /** When Today offers to wrap up the day, `HH:mm` in the account's zone; null: never. */
    wrapUpAt: text('wrap_up_at').default('18:00'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_key').on(t.email),
    uniqueIndex('users_username_key').on(t.username),
    check('users_role_check', inList(t.role, ROLES)),
    check('users_theme_check', inList(t.theme, THEMES)),
    check('users_username_lowered_check', sql`${t.username} = lower(${t.username})`),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    /** SHA-256 of the cookie token, hex. Sessions are looked up by it. */
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // Unique indexes rather than `.unique()`, matching what the migrations created.
  (t) => [
    uniqueIndex('sessions_token_hash_idx').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId),
  ],
)

/**
 * Links by which an admin lets a person set a new password. Kept by hash as sessions are, and
 * like them never in a dump: a restore would make a used one work again.
 */
export const passwordResets = pgTable('password_resets', {
  /** SHA-256 of the link's token, hex. */
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id')
    .$type<UserId>()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Empty once that account is gone. */
  madeById: uuid('made_by_id')
    .$type<UserId>()
    .references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
})

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').$type<WorkspaceId>().primaryKey(),
    kind: text('kind').$type<WorkspaceKind>().notNull().default('private'),
    /** A team's only: a private workspace goes by its account. */
    name: text('name'),
    color: text('color').$type<ProjectColor>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * When this workspace came to be in the new layout: at registration for a new one, at the end
     * of its move for one from before the redesign. Null means the move is still owed, and the
     * server will not serve it until then.
     */
    movedAt: timestamp('moved_at', { withTimezone: true }),
    /** Set while a team is deleted: after this moment it is removed for ever. */
    deletedUntil: timestamp('deleted_until', { withTimezone: true }),
  },
  (t) => [
    check('workspaces_kind_check', inList(t.kind, WORKSPACE_KINDS)),
    check('workspaces_color_check', inList(t.color, projectColors)),
    check(
      'workspaces_team_named',
      sql`(${t.kind} = 'team') = (${t.name} is not null) and (${t.kind} = 'team') = (${t.color} is not null)`,
    ),
    check('workspaces_deleted_check', sql`${t.deletedUntil} is null or ${t.kind} = 'team'`),
  ],
)

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The default is right for a private workspace: its one member owns it. */
    role: text('role').$type<TeamRole>().notNull().default('owner'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // Every request finds its account's workspace by the user, not by the workspace.
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('workspace_members_user_idx').on(t.userId),
    // A second owner of a private workspace would have it as their home, with all that is in it.
    uniqueIndex('workspace_members_owner_key')
      .on(t.workspaceId)
      .where(sql`${t.role} = 'owner'`),
    check('workspace_members_role_check', inList(t.role, TEAM_ROLES)),
  ],
)

/** What a module's own table points at with a foreign key: the workspace that owns its rows. */
export const workspaceKeys = { id: workspaces.id }
/** The same, for who made, changed or deleted something: an account. */
export const userKeys = { id: users.id }
/** The same, for a person in a workspace: what is his there goes, or is nobody's, when he leaves. */
export const memberKeys = {
  workspaceId: workspaceMembers.workspaceId,
  userId: workspaceMembers.userId,
}
