import {
  TASK_STATUSES,
  type TaskStatus,
  type ProjectId,
  type Repeat,
  type StageId,
  type TaskId,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import {
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { inList } from '../../platform/db/sql'
import { memberKeys, userKeys, workspaceKeys } from '../../shell/auth'
import { projectKeys, stageKeys } from '../../shell/projects'

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').$type<TaskId>().primaryKey(),
    // The project's, carried so that every row hanging off a task can be held to its workspace by
    // a foreign key.
    workspaceId: uuid('workspace_id').$type<WorkspaceId>().notNull(),
    // Every task carries its project, so a project's tasks need no recursion.
    projectId: uuid('project_id').$type<ProjectId>().notNull(),
    parentId: uuid('parent_id').$type<TaskId>(),
    title: text('title').notNull(),
    notes: text('notes'),
    status: text('status').$type<TaskStatus>().notNull(),
    // A calendar day, not an instant.
    scheduledOn: date('scheduled_on'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    // COLLATE "C" is added in the migration SQL; (rank, id) is the sibling order.
    rank: text('rank').notNull(),
    /** Where this has got to, one of its project's stages, and since when. */
    stageId: uuid('stage_id').$type<StageId>(),
    stageSince: timestamp('stage_since', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /**
     * When "Keep" was said to it as an untouched leaf: not listed again for eight weeks. Not
     * progress, so not in the log.
     */
    keptAt: timestamp('kept_at', { withTimezone: true }),
    /** How it comes round again; only a leaf repeats. */
    repeat: jsonb('repeat').$type<Repeat>(),
    /** The one made when this one was done or cancelled, so it is made once and undone with it. */
    nextId: uuid('next_id')
      .$type<TaskId>()
      .references((): AnyPgColumn => tasks.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Who made it and who last changed it; empty from before teams, or when the account is gone. */
    madeById: uuid('made_by_id')
      .$type<UserId>()
      .references(() => userKeys.id, { onDelete: 'set null' }),
    changedById: uuid('changed_by_id')
      .$type<UserId>()
      .references(() => userKeys.id, { onDelete: 'set null' }),
    /**
     * The `updated_at` that `changed_by_id` goes with. Another one there: the row was changed since
     * by what does not say who, a version before this or the server itself.
     */
    changedByAt: timestamp('changed_by_at', { withTimezone: true }),
    /** In a team, the member whose task it is; empty when he leaves the team. */
    assigneeId: uuid('assignee_id').$type<UserId>(),
    /**
     * Who gave it to him, and when he first opened it. Both mean nothing without an assignee: when
     * he leaves, only his own column is emptied.
     */
    assignedById: uuid('assigned_by_id')
      .$type<UserId>()
      .references(() => userKeys.id, { onDelete: 'set null' }),
    assigneeSeenAt: timestamp('assignee_seen_at', { withTimezone: true }),
    completedById: uuid('completed_by_id')
      .$type<UserId>()
      .references(() => userKeys.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('tasks_project_id_idx').on(t.projectId),
    index('tasks_parent_id_idx').on(t.parentId),
    // For a delete: the database looks for the task before each one that goes.
    index('tasks_next_idx')
      .on(t.nextId)
      .where(sql`${t.nextId} is not null`),
    check('tasks_status_check', inList(t.status, TASK_STATUSES)),
    unique('tasks_workspace_id_id_key').on(t.workspaceId, t.id),
    // The project and the parent are in the task's own workspace.
    foreignKey({
      name: 'tasks_project_fk',
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projectKeys.workspaceId, projectKeys.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'tasks_parent_fk',
      columns: [t.workspaceId, t.parentId],
      foreignColumns: [t.workspaceId, t.id],
    }).onDelete('cascade'),
    // In the task's workspace; a stage still in use cannot be deleted, so `set null` never fires.
    foreignKey({
      name: 'tasks_stage_fk',
      columns: [t.workspaceId, t.stageId],
      foreignColumns: [stageKeys.workspaceId, stageKeys.id],
    }).onDelete('set null'),
    index('tasks_stage_idx').on(t.stageId),
    // Only a member of the task's workspace. The migration says which column to empty, which
    // cannot be said here: `workspace_id` stays.
    foreignKey({
      name: 'tasks_assignee_fk',
      columns: [t.workspaceId, t.assigneeId],
      foreignColumns: [memberKeys.workspaceId, memberKeys.userId],
    }).onDelete('set null'),
    index('tasks_assignee_idx')
      .on(t.workspaceId, t.assigneeId)
      .where(sql`${t.assigneeId} is not null`),
    index('tasks_assigned_by_idx')
      .on(t.assignedById)
      .where(sql`${t.assignedById} is not null`),
    index('tasks_completed_by_idx')
      .on(t.completedById)
      .where(sql`${t.completedById} is not null`),
  ],
)

/** Which task waits for which: a graph separate from the parent tree, across projects. */
export const taskDependencies = pgTable(
  'task_dependencies',
  {
    /** Has to finish first. */
    blockerId: uuid('blocker_id').$type<TaskId>().notNull(),
    /** Waits. */
    blockedId: uuid('blocked_id').$type<TaskId>().notNull(),
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaceKeys.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index('task_dependencies_blocked_idx').on(t.blockedId),
    check('task_dependencies_not_self', sql`${t.blockerId} <> ${t.blockedId}`),
    // Both tasks are in the dependency's workspace.
    foreignKey({
      name: 'task_dependencies_blocker_fk',
      columns: [t.workspaceId, t.blockerId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'task_dependencies_blocked_fk',
      columns: [t.workspaceId, t.blockedId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete('cascade'),
  ],
)

export type Task = typeof tasks.$inferSelect
