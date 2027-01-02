import { api, type ObjectType, type TaskPerson } from '@ctws/contracts'
import type { FastifyRequest } from 'fastify'
import { stagesOf } from '../../shell/projects'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Queryable } from '../../platform/db/client'
import { SAVE_HEADER, saveOf } from '../../platform/http/saveOrder'
import { LONG_SAVE, on, serve } from '../../platform/http/serve'
import { actorOf, currentUser, readerOf, todayOf } from '../../shell/auth'
import { nextAbout, type LinkRegistry } from '../../shell/links'
import { signersOf, whoAre } from '../../shell/members'
import { relatedAmong } from '../../shell/relations'
import { reminderDays } from '../../shell/reminders'
import { pullRequestsOf } from '../../shell/resources'
import {
  addDependency,
  createTask,
  deleteTask,
  keepTask,
  removeDependency,
  updateTask,
} from './service'
import {
  type ReaderAndNames,
  toCalendarEntry,
  toReadyResponse,
  toSearchResponse,
  toTaskResponse,
  toTodayResponse,
} from './mapper'
import { seeTask } from './person'
import type { Task } from './tables'
import {
  blockersFor,
  getTask,
  listProjectMovement,
  listReady,
  listReview,
  listReviewWeeks,
  listTaskCalendar,
  listToday,
  projectBoard,
  searchTasks,
  taskDependencyLists,
  listPushed,
  listUntouched,
  listUntouchedPlan,
  listDay,
  BOARD_TX,
  listAllTasks,
  type OfPerson,
} from './queries'

/** The account's day and zone, which a repeat counts from. */
const calendarOf = (req: FastifyRequest) => ({
  today: todayOf(req),
  zone: currentUser(req).timezone,
})

/** The tasks of `person`, as the one who asks means it. */
const ofPerson = (req: FastifyRequest, person: TaskPerson): OfPerson =>
  person === 'me' ? currentUser(req).id : person

/** Who reads these tasks, and the people they name: a second read, and none where there are none. */
const seenBy = async (
  q: Queryable,
  req: FastifyRequest,
  rows: readonly Task[],
): Promise<ReaderAndNames> => ({
  by: currentUser(req).id,
  who: await whoAre(q, [...rows.map((t) => t.assigneeId), ...signersOf(readerOf(req), rows)]),
})

const taskFor = async (q: Queryable, req: FastifyRequest, task: Task) =>
  toTaskResponse(task, await seenBy(q, req, [task]))

/** What a write says besides the task, where there is something. */
const saidOf = <T extends object>(said: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(said).filter(([, v]) => v && Object.keys(v as object).length > 0),
  ) as Partial<T>

export const taskRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  serve(app, [
    on(api.tasks.all, async (req) => {
      const { workspaceId } = currentUser(req)
      // One snapshot, or a task finished meanwhile would be listed open beside counts without it.
      return app.db.transaction(async (tx) => {
        const all = await listAllTasks(tx, workspaceId, ofPerson(req, req.query.person))
        const ids = all.tasks.map((t) => t.id)
        const seen = await seenBy(tx, req, all.tasks)
        const stages = await stagesOf(
          tx,
          workspaceId,
          all.projects.map((p) => p.projectId),
        )
        return {
          projects: all.projects.map((p) => ({ ...p, stages: stages.get(p.projectId) ?? [] })),
          tasks: all.tasks.map((t) => toTaskResponse(t, seen)),
          children: Object.fromEntries(all.children),
          blockers: Object.fromEntries(await blockersFor(tx, workspaceId, ids)),
          organisations: Object.fromEntries(
            await relatedAmong(registry, tx, readerOf(req), { type: 'task', ids }, 'organisation'),
          ),
          total: all.total,
          reminders: Object.fromEntries(await reminderDays(tx, actorOf(req), 'task', ids)),
        }
      }, BOARD_TX)
    }),

    on(api.tasks.calendar, async (req) => {
      const user = currentUser(req)
      const rows = await listTaskCalendar(
        app.db,
        user.workspaceId,
        user.timezone,
        req.query,
        app.clock(),
      )
      const who = await whoAre(
        app.db,
        rows.map((t) => t.assigneeId),
      )
      return { entries: rows.map((t) => toCalendarEntry(t, { who })) }
    }),

    on(api.tasks.today, async (req) => {
      const user = currentUser(req)
      const rows = await listToday(
        app.db,
        user.workspaceId,
        user.timezone,
        app.clock(),
        ofPerson(req, req.query.person),
      )
      const seen = await seenBy(app.db, req, rows)
      const blockers = await blockersFor(
        app.db,
        user.workspaceId,
        rows.map((t) => t.id),
      )
      return { tasks: rows.map((t) => toTodayResponse(t, blockers, seen)) }
    }),

    on(api.tasks.ready, async (req) => {
      const user = currentUser(req)
      const rows = await listReady(
        app.db,
        user.workspaceId,
        user.timezone,
        app.clock(),
        ofPerson(req, req.query.person),
      )
      const seen = await seenBy(app.db, req, rows)
      return { tasks: rows.map((t) => toReadyResponse(t, seen)) }
    }),

    on(api.tasks.reviewWeeks, async (req) => {
      const user = currentUser(req)
      return { weeks: await listReviewWeeks(app.db, user.workspaceId, user.timezone, app.clock()) }
    }),

    on(api.tasks.review, async (req) => {
      const user = currentUser(req)
      return listReview(app.db, user.workspaceId, user.timezone, req.query, app.clock())
    }),

    on(api.tasks.day, async (req) => {
      const user = currentUser(req)
      return listDay(app.db, user.workspaceId, user.timezone, req.query.day)
    }),

    on(api.tasks.untouchedPlan, async (req) => {
      const user = currentUser(req)
      const rows = await listUntouchedPlan(app.db, user.workspaceId, user.timezone, req.query.day)
      const seen = await seenBy(app.db, req, rows)
      return { tasks: rows.map((t) => toTaskResponse(t, seen)) }
    }),

    on(api.tasks.pushed, async (req) => {
      const user = currentUser(req)
      return { tasks: await listPushed(app.db, user.workspaceId, user.timezone, req.query) }
    }),

    on(api.tasks.untouched, async (req) => {
      const { rows, total } = await listUntouched(
        app.db,
        currentUser(req).workspaceId,
        app.clock(),
        req.query.all !== undefined,
      )
      const seen = await seenBy(app.db, req, rows)
      return { tasks: rows.map((t) => toTaskResponse(t, seen)), total }
    }),

    on(api.tasks.keep, async (req) => {
      await keepTask(app.db, actorOf(req), req.params.id)
    }),

    on(api.tasks.seen, async (req) => {
      await seeTask(app.db, actorOf(req), req.params.id)
    }),

    on(api.tasks.movement, async (req) => {
      const user = currentUser(req)
      const projects = await listProjectMovement(
        app.db,
        user.workspaceId,
        user.timezone,
        app.clock(),
      )
      return { projects }
    }),

    on(api.tasks.search, async (req) => {
      const { rows, page } = await searchTasks(
        app.db,
        currentUser(req).workspaceId,
        req.query.q,
        req.query,
      )
      const seen = await seenBy(app.db, req, rows)
      return { tasks: rows.map((t) => toSearchResponse(t, seen)), page }
    }),

    // A project's tasks: the project is a filter on this collection, not a path segment.
    on(api.tasks.board, async (req) => {
      const user = currentUser(req)
      const board = await projectBoard(
        app.db,
        user.workspaceId,
        req.query.projectId,
        user.timezone,
        app.clock(),
        ofPerson(req, req.query.person),
      )
      const seen = await seenBy(app.db, req, board.tasks)
      const organisations = await relatedAmong(
        registry,
        app.db,
        readerOf(req),
        { type: 'task', ids: board.tasks.map((t) => t.id) },
        'organisation',
      )
      // A card reads the soonest of what comes next about its node, the nodes above it and their
      // organisations.
      const byId = new Map(board.tasks.map((t) => [t.id, t]))
      const about = new Map<string, ObjectType>()
      for (const staged of board.tasks.filter((t) => t.stageId !== null)) {
        for (let t = byId.get(staged.id); t; t = t.parentId ? byId.get(t.parentId) : undefined) {
          if (about.has(t.id)) break
          about.set(t.id, 'task')
          for (const o of organisations.get(t.id) ?? []) about.set(o.id, 'organisation')
        }
      }
      const next = await nextAbout(
        registry,
        app.db,
        user.workspaceId,
        [...about].map(([id, type]) => ({ type, id })),
        { now: app.clock(), projectId: req.query.projectId },
      )
      return {
        stages:
          (await stagesOf(app.db, user.workspaceId, [req.query.projectId])).get(
            req.query.projectId,
          ) ?? [],
        tasks: board.tasks.map((t) => toTaskResponse(t, seen)),
        rollups: Object.fromEntries(board.rollups),
        blockers: Object.fromEntries(board.blockers),
        organisations: Object.fromEntries(organisations),
        next: Object.fromEntries(next),
        pullRequests: Object.fromEntries(
          await pullRequestsOf(
            app.db,
            user.workspaceId,
            'task',
            board.tasks.map((t) => t.id),
          ),
        ),
      }
    }),

    on(api.tasks.create, async (req) => {
      const made = await createTask(app.db, actorOf(req), req.body, calendarOf(req))
      return { ...(await taskFor(app.db, req, made.task)), ...saidOf({ replaced: made.replaced }) }
    }),

    on(api.tasks.get, async (req) =>
      taskFor(app.db, req, await getTask(app.db, currentUser(req).workspaceId, req.params.id)),
    ),

    on(
      api.tasks.update,
      async (req) => {
        const { task, ...said } = await updateTask(
          app.db,
          actorOf(req),
          req.params.id,
          req.body,
          calendarOf(req),
          saveOf(req.headers[SAVE_HEADER]),
        )
        return { ...(await taskFor(app.db, req, task)), ...saidOf(said) }
      },
      LONG_SAVE,
    ),

    on(api.tasks.remove, async (req) => {
      const { series, untouched } = req.query
      const how = { series, cal: calendarOf(req), untouched: untouched !== undefined }
      return { undo: await deleteTask(app.db, actorOf(req), req.params.id, how) }
    }),

    on(api.tasks.dependencies, async (req) =>
      taskDependencyLists(app.db, currentUser(req).workspaceId, req.params.id),
    ),

    // `:id` waits for `:blockerId`.
    on(api.tasks.addDependency, async (req) => {
      await addDependency(app.db, actorOf(req), {
        blockedId: req.params.id,
        blockerId: req.params.blockerId,
      })
    }),

    on(api.tasks.removeDependency, async (req) => {
      await removeDependency(app.db, actorOf(req), {
        blockedId: req.params.id,
        blockerId: req.params.blockerId,
      })
    }),
  ])
}
