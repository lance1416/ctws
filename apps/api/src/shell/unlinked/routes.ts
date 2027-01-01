import {
  api,
  UNLINKED_LISTED,
  type LinkCandidate,
  type ObjectType,
  type UnlinkedPlaceBody,
} from '@ctws/contracts'
import { linkUnlinked, unlinkedIn, unlinkMention, type Unlinked } from '@ctws/core'
import { and, eq } from 'drizzle-orm'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Queryable } from '../../platform/db/client'
import type { Actor, Reader } from '../../platform/db/scope'
import { DomainError, NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { actorOf, readerOf } from '../auth/authenticated'
import type { LinkRegistry } from '../links/registry'
import type { TextSource } from '../module'
import { unlinkedDismissed } from './tables'

type Target = { type: ObjectType; id: string }
type Found = Unlinked & { source: Target }

/** The text changed since the place was read: its sentence or its name is not there now. */
class PlaceMovedError extends DomainError {
  constructor() {
    super('conflict', {
      type: 'urn:ctws:problem:unlinked-place-moved',
      title: 'That text has changed since it was read.',
    })
  }
}

/** The thing's title and its other names, or null when the workspace does not see it. */
async function namesOf(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  target: Target,
): Promise<string[] | null> {
  const { workspaceId } = reader
  const linkable = registry.of(target.type)
  const [thing] = await linkable.rows(q, reader, { ids: [target.id], limit: 1 })
  if (!thing) return null
  const others = (await linkable.otherNames?.(q, workspaceId, target.id)) ?? []
  return [thing.title, ...others]
}

/**
 * Where a person, project or organisation is named in other things' text without an @: the
 * sources asked for any of its names, each sentence then read for them, and what was let be
 * ("Not this one") left out. The thing's own text is not looked in.
 *
 * The newest thing first, by when it was made: linking one place is an edit of its thing, which must
 * not move the others. The places in one text are in the order of the text.
 */
async function findUnlinked(
  registry: LinkRegistry,
  sources: readonly TextSource[],
  q: Queryable,
  reader: Reader,
  target: Target,
): Promise<Found[] | null> {
  const { workspaceId } = reader
  const names = await namesOf(registry, q, reader, target)
  if (!names) return null
  const dismissed = await q
    .select()
    .from(unlinkedDismissed)
    .where(
      and(
        eq(unlinkedDismissed.workspaceId, workspaceId),
        eq(unlinkedDismissed.targetType, target.type),
        eq(unlinkedDismissed.targetId, target.id),
      ),
    )
  const letBe = new Set(dismissed.map((d) => `${d.sourceType}:${d.sourceId}:${d.excerpt}`))
  const texts = []
  for (const { type, find } of sources) {
    for (const row of await find(q, workspaceId, names)) texts.push({ type, ...row })
  }
  texts.sort((a, b) => +b.createdAt - +a.createdAt || (a.id < b.id ? 1 : -1))
  const found: Found[] = []
  for (const { type, id, text } of texts) {
    if (type === target.type && id === target.id) continue
    for (const place of unlinkedIn(text, names, target)) {
      if (letBe.has(`${type}:${id}:${place.excerpt}`)) continue
      found.push({ ...place, source: { type, id } })
    }
  }
  return found
}

/** Each source thing named as a link to it is; one no longer seen is left out. */
async function named(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  found: readonly Found[],
) {
  const titles = new Map<string, LinkCandidate>()
  for (const type of new Set(found.map((f) => f.source.type))) {
    const ids = [...new Set(found.filter((f) => f.source.type === type).map((f) => f.source.id))]
    for (const t of await registry.of(type).rows(q, reader, { ids, limit: ids.length })) {
      titles.set(`${type}:${t.id}`, t)
    }
  }
  return found.flatMap((f) => {
    const source = titles.get(`${f.source.type}:${f.source.id}`)
    return source ? [{ ...f, source }] : []
  })
}

/** Unlinked mentions belong to the shell: any module's text may name any module's thing. */
export const unlinkedRoutes: FastifyPluginAsyncZod<{
  registry: LinkRegistry
  sources: readonly TextSource[]
}> = async (app, { registry, sources }) => {
  const sourceOf = (type: ObjectType) => sources.find((s) => s.type === type)

  /** The text of the place written anew by `change`, when it still reads as the place says. */
  const rewritePlace = async (
    ctx: Actor,
    target: Target,
    { source, ...place }: UnlinkedPlaceBody,
    change: typeof linkUnlinked,
  ) => {
    const text = sourceOf(source.type)
    if (!text || !(await namesOf(registry, app.db, ctx, target))) {
      throw new NotFound('Object')
    }
    await app.db.transaction(async (tx) => {
      const was = await text.read(tx, ctx.workspaceId, source.id)
      if (was === null) throw new NotFound('Object')
      const next = change(was, place, target)
      if (next === null || !(await text.rewrite(tx, ctx, source.id, was, next))) {
        throw new PlaceMovedError()
      }
    })
  }

  serve(app, [
    on(api.unlinked.of, async (req) => {
      const reader = readerOf(req)
      const found = await findUnlinked(registry, sources, app.db, reader, req.params)
      if (!found) throw new NotFound('Object')
      const items = await named(registry, app.db, reader, found)
      const listed = req.query.all ? items : items.slice(0, UNLINKED_LISTED)
      return { items: listed, total: items.length }
    }),

    on(api.unlinked.link, (req) => rewritePlace(actorOf(req), req.params, req.body, linkUnlinked)),
    on(api.unlinked.unlink, (req) =>
      rewritePlace(actorOf(req), req.params, req.body, unlinkMention),
    ),

    on(api.unlinked.dismiss, async (req) => {
      const ctx = actorOf(req)
      if (!(await namesOf(registry, app.db, ctx, req.params))) {
        throw new NotFound('Object')
      }
      await app.db
        .insert(unlinkedDismissed)
        .values({
          workspaceId: ctx.workspaceId,
          targetType: req.params.type,
          targetId: req.params.id,
          sourceType: req.body.source.type,
          sourceId: req.body.source.id,
          excerpt: req.body.excerpt,
          createdAt: ctx.now,
        })
        .onConflictDoNothing()
    }),
  ])
}
