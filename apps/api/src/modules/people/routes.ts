import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { SAVE_HEADER, saveOf } from '../../platform/http/saveOrder'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser, todayOf } from '../../shell/auth'
import {
  bytesOf,
  keepPhoto,
  PHOTO_BODY,
  putBackPhoto,
  storeOf,
  takeOffPhoto,
} from '../../shell/files'
import type { LinkRegistry } from '../../shell/links'
import { NotFound } from '../../platform/errors'
import { birthdayEntries, listBirthdays, previewBirthday } from './birthdays'
import { dueForTouch, lastInTouchAt, touchOf } from './cadence'
import { listCircles, putCircles, setCircleTouch } from './circles'
import { addItem, aliasList, changeItem, channelList, removeItem, roleList } from './items'
import { toPersonResponse } from './mapper'
import { peopleRows } from './list'
import { getPerson, listPeople, searchPeople } from './queries'
import { personHolder } from './photo'
import { createPerson, replaceRoles, deletePerson, setTouchLater, updatePerson } from './service'
import { peopleInTouch } from './touch'

export const personRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  serve(app, [
    on(api.people.touch, async (req) => {
      const user = currentUser(req)
      return peopleInTouch(registry, app.db, user.workspaceId, app.clock(), user.timezone)
    }),

    on(api.people.list, async (req) => {
      const { rows, page } = await listPeople(app.db, currentUser(req).workspaceId, req.query)
      return { people: rows.map((p) => toPersonResponse(p, todayOf(req))), page }
    }),

    on(api.people.rows, async (req) => {
      const user = currentUser(req)
      return peopleRows(registry, app.db, user.workspaceId, req.query, app.clock(), user.timezone)
    }),

    on(api.people.birthdays, async (req) => {
      const user = currentUser(req)
      return listBirthdays(app.db, user.workspaceId, app.clock(), user.timezone)
    }),

    on(api.people.circles, async (req) => ({
      circles: await listCircles(app.db, currentUser(req).workspaceId),
    })),

    on(api.people.putCircles, async (req) => ({
      circles: await app.db.transaction((tx) => putCircles(tx, actorOf(req), req.body)),
    })),

    on(api.people.calendar, async (req) => ({
      entries: await birthdayEntries(app.db, currentUser(req).workspaceId, req.query),
    })),

    on(api.people.birthdayPreview, async (req) => {
      const { calendar, year, month, day, leap, hour } = req.query
      return previewBirthday(
        { calendar, year: year ?? null, month, day, leapMonth: leap === 'true' },
        hour ?? null,
        todayOf(req),
      )
    }),

    on(api.people.search, async (req) => {
      const { rows, page } = await searchPeople(
        app.db,
        currentUser(req).workspaceId,
        req.query.q,
        req.query,
      )
      return { people: rows.map((p) => toPersonResponse(p, todayOf(req))), page }
    }),

    on(api.people.get, async (req) => {
      const row = await getPerson(app.db, currentUser(req).workspaceId, req.params.id)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.create, async (req) => {
      const created = await createPerson(app.db, actorOf(req), req.body)
      return toPersonResponse(created, todayOf(req))
    }),

    on(api.people.update, async (req) => {
      const save = saveOf(req.headers[SAVE_HEADER])
      const updated = await updatePerson(app.db, actorOf(req), req.params.id, req.body, save)
      return toPersonResponse(updated, todayOf(req))
    }),

    on(api.people.remove, async (req) => {
      await deletePerson(app.db, actorOf(req), req.params.id)
      return { undo: null }
    }),

    on(
      api.people.setPhoto,
      async (req) => {
        const ctx = actorOf(req)
        const holder = personHolder(ctx.workspaceId, req.params.id)
        const avatarId = await keepPhoto(
          app.db,
          storeOf(app),
          ctx,
          holder,
          bytesOf(req.body),
          req.query,
        )
        return { avatarId }
      },
      PHOTO_BODY,
    ),

    on(api.people.removePhoto, async (req) => {
      storeOf(app)
      const ctx = actorOf(req)
      const token = await takeOffPhoto(app.db, ctx, personHolder(ctx.workspaceId, req.params.id))
      if (!token) throw new NotFound('Photo')
      return { undoToken: token }
    }),

    on(api.people.restorePhoto, async (req) => {
      storeOf(app)
      const ctx = actorOf(req)
      const holder = personHolder(ctx.workspaceId, req.params.id)
      return { avatarId: await putBackPhoto(app.db, ctx, holder, req.body.undoToken) }
    }),

    on(api.people.getInTouch, async (req) => {
      const user = currentUser(req)
      return {
        people: await dueForTouch(registry, app.db, user.workspaceId, app.clock(), user.timezone),
      }
    }),

    on(api.people.touchOf, async (req) => {
      const user = currentUser(req)
      const touch = await touchOf(
        registry,
        app.db,
        user.workspaceId,
        req.params.id,
        app.clock(),
        user.timezone,
      )
      if (!touch) throw new NotFound('Person')
      return touch
    }),

    on(api.people.touchLater, async (req) => {
      const user = currentUser(req)
      const ctx = actorOf(req)
      await getPerson(app.db, user.workspaceId, req.params.id)
      const since = await lastInTouchAt(registry, app.db, user.workspaceId, req.params.id, ctx.now)
      await setTouchLater(app.db, ctx, req.params.id, { until: req.body.until, since })
      const touch = await touchOf(
        registry,
        app.db,
        user.workspaceId,
        req.params.id,
        ctx.now,
        user.timezone,
      )
      return touch!
    }),

    on(api.people.setCircleTouch, async (req) => {
      const ctx = actorOf(req)
      await setCircleTouch(app.db, ctx, req.params.id, req.body.touchEvery)
      return { circles: await listCircles(app.db, ctx.workspaceId) }
    }),

    on(api.people.putRoles, async (req) => {
      const updated = await replaceRoles(app.db, actorOf(req), req.params.id, req.body.roles)
      return toPersonResponse(updated, todayOf(req))
    }),

    on(api.people.addRole, async (req) => {
      const { at, ...item } = req.body
      const row = await addItem(app.db, actorOf(req), req.params.id, roleList, item, at)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.updateRole, async (req) => {
      const { id, itemId } = req.params
      const row = await changeItem(app.db, actorOf(req), id, roleList, itemId, req.body)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.removeRole, async (req) => {
      const { id, itemId } = req.params
      const { person, removed } = await removeItem(app.db, actorOf(req), id, roleList, itemId)
      return { person: toPersonResponse(person, todayOf(req)), removed }
    }),

    on(api.people.addChannel, async (req) => {
      const { at, ...item } = req.body
      const row = await addItem(app.db, actorOf(req), req.params.id, channelList, item, at)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.updateChannel, async (req) => {
      const { id, itemId } = req.params
      const row = await changeItem(app.db, actorOf(req), id, channelList, itemId, req.body)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.removeChannel, async (req) => {
      const { id, itemId } = req.params
      const { person, removed } = await removeItem(app.db, actorOf(req), id, channelList, itemId)
      return { person: toPersonResponse(person, todayOf(req)), removed }
    }),

    on(api.people.addAlias, async (req) => {
      const { at, ...item } = req.body
      const row = await addItem(app.db, actorOf(req), req.params.id, aliasList, item, at)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.updateAlias, async (req) => {
      const { id, itemId } = req.params
      const row = await changeItem(app.db, actorOf(req), id, aliasList, itemId, req.body)
      return toPersonResponse(row, todayOf(req))
    }),

    on(api.people.removeAlias, async (req) => {
      const { id, itemId } = req.params
      const { person, removed } = await removeItem(app.db, actorOf(req), id, aliasList, itemId)
      return { person: toPersonResponse(person, todayOf(req)), removed }
    }),
  ])
}
