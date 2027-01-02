import {
  type ConnectBody,
  type ConnectionPairResponse,
  type ConnectResponse,
  type DisconnectResponse,
  idFrom,
  organisationId,
  type UndoStep,
} from '@ctws/contracts'
import type { Tx } from '../../platform/db/client'
import { DomainError, NotFound } from '../../platform/errors'
import { type Endpoint, exists } from '../links/read'
import { relationsAmong } from '../relations/read'
import {
  addRelation,
  assertLineStill,
  findRelation,
  getRelation,
  noteRelation,
  removeRelation,
  restoreRelation,
} from '../relations/store'
import { forgetAddresses } from '../resources'
import { type Asking, fieldBetween, isTaken, pairOf, wholesOf } from './read'
import { type ConnectionFieldSource, named, type Whole } from './source'

const refused = (detail: string) => new DomainError('unprocessable', { detail })

async function bothThere(w: Asking, tx: Tx, a: Endpoint, b: Endpoint): Promise<void> {
  for (const end of [a, b]) {
    if (!(await exists(w.registry, tx, w.ctx, end))) throw new NotFound('Object')
  }
}

/** Which of the two holds the field, and what goes in it. */
const sides = (field: ConnectionFieldSource, a: Whole, b: Whole) =>
  field.holder === a.type && field.values.includes(b.type) ? [a, b] : [b, a]

/** Puts `value` in a field of every row of the holder that has not got it. */
async function fill(
  w: Asking,
  tx: Tx,
  field: ConnectionFieldSource,
  holder: Whole,
  value: Endpoint,
  jobTitle: string | null,
): Promise<UndoStep[]> {
  const held = await field.held(tx, w.ctx.workspaceId, holder.ids)
  const steps: UndoStep[] = []
  for (const id of holder.ids) {
    const mine = held.filter((h) => h.holder === id)
    if (mine.some((h) => h.value === value.id)) continue
    const was = field.one ? mine[0]?.value : undefined
    // Their latest, after the jobs they have.
    const role = { organisationId: idFrom(organisationId, value.id), title: jobTitle }
    await field.put(tx, w, id, value, jobTitle ? { jobs: [{ at: mine.length, role }] } : {})
    const at = { field: field.field, holder: { type: holder.type, id } }
    steps.push(
      was === undefined
        ? { do: 'take', ...at, value }
        : { do: 'put', ...at, value: { type: value.type, id: was }, over: value.id },
    )
  }
  return steps
}

/** Empties a field of every row of the holder of what is in it of `value`. */
async function empty(
  w: Asking,
  tx: Tx,
  field: ConnectionFieldSource,
  holder: Whole,
  value: Whole,
): Promise<UndoStep[]> {
  const steps: UndoStep[] = []
  for (const h of await field.held(tx, w.ctx.workspaceId, holder.ids)) {
    if (!value.ids.includes(h.value)) continue
    const what = { type: value.type, id: h.value }
    const kept = await field.take(tx, w, h.holder, what)
    steps.push({
      do: 'put',
      field: field.field,
      holder: { type: holder.type, id: h.holder },
      value: what,
      over: null,
      ...kept,
    })
  }
  return steps
}

export async function connect(w: Asking, tx: Tx, body: ConnectBody): Promise<ConnectResponse> {
  const { from, to, as, move, why, jobTitle } = body
  await bothThere(w, tx, from, to)
  const [own, far] = await wholesOf(w, tx, from, to)
  if (own.type === far.type && own.ids.includes(to.id)) {
    throw refused('a thing cannot be connected to itself')
  }
  const before = await pairOf(w, tx, from, to)
  const already = before.reasons.some((r) => r.how === 'field' || r.how === 'linked')
  const undo: UndoStep[] = []

  const field = fieldBetween(w.sources, from.type, to.type, (f) => f.connects)
  const state = before.field?.state
  if (as === 'field' && !field) throw refused('these two kinds have no field for each other')
  if (as === 'field' && state === 'taken' && !move) {
    throw new DomainError('conflict', {
      detail: `it is in ${before.field?.holds?.title ?? 'another'} now`,
    })
  }
  const inField =
    as === 'field' ? state !== 'here' : as === undefined && !already && state === 'free'
  if (jobTitle && !(inField && field?.field === 'works-at')) {
    throw refused('a role is said of a job that starts here')
  }
  if (field && inField) {
    const [holder, value] = sides(field, own, far)
    undo.push(...(await fill(w, tx, field, holder!, endOf(value!, from, to), jobTitle ?? null)))
  }

  const link = before.reasons.find((r) => r.how === 'linked')
  // Alone in a workspace, nobody else can write over the line.
  const left = (note: string | null) => (w.ctx.isTeam ? { ifStill: { note } } : {})
  const byLink = as === 'link' || (as === undefined && !already && !inField)
  if (link && why && why !== link.note) {
    await noteRelation(tx, w.ctx, link.relationId, why)
    undo.unshift({ do: 'why', relationId: link.relationId, note: link.note, ...left(why) })
  } else if (!link && (byLink || why)) {
    const { relation } = await addRelation(tx, w.ctx, { from, to, note: why })
    undo.unshift({ do: 'unlink', relationId: relation.id, ...left(relation.note) })
  }
  const [there] = await named(w.registry, tx, w.ctx, to.type, [to.id])
  return { ...(await pairOf(w, tx, from, to)), title: there!.title, already, undo }
}

/** The one of the two asked about that a whole is of. */
const endOf = (whole: Whole, a: Endpoint, b: Endpoint) =>
  whole.type === a.type && whole.ids.includes(a.id) ? a : b

export async function disconnect(
  w: Asking,
  tx: Tx,
  from: Endpoint,
  to: Endpoint,
): Promise<DisconnectResponse> {
  await bothThere(w, tx, from, to)
  const [own, far] = await wholesOf(w, tx, from, to)
  const before = await pairOf(w, tx, from, to)
  if (!before.canDisconnect) throw new DomainError('conflict', { detail: standsBy(before) })

  const undo: UndoStep[] = []
  const taken = isTaken(w.sources, from.type, to.type)
  for (const field of new Set(
    before.reasons.filter(taken).flatMap((r) => (r.how === 'field' ? [r.field] : [])),
  )) {
    const held = field === 'waited-on-by' ? 'waiting-on' : field
    const source = fieldBetween(w.sources, from.type, to.type, (f) => f.field === held)
    if (!source) continue
    const [holder, value] = sides(source, own, far)
    // Of two of one kind either may hold it: the name of the field says which.
    undo.push(
      ...(from.type === to.type && field === 'waited-on-by'
        ? await empty(w, tx, source, far, own)
        : await empty(w, tx, source, holder!, value!)),
    )
  }
  for (const { id, reason, type } of await relationsAmong(tx, w.ctx.workspaceId, own)) {
    if (reason.how !== 'linked' || type !== to.type || !far.ids.includes(id)) continue
    const row = await getRelation(tx, w.ctx.workspaceId, reason.relationId)
    await removeRelation(tx, w.ctx, row.id)
    undo.push({
      do: 'link',
      relationId: row.id,
      from: { type: row.fromType, id: row.fromId },
      to: { type: row.toType, id: row.toId },
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    })
  }
  if (undo.some((step) => step.do === 'link')) await forgetAddresses(tx, w.ctx, own, far)
  return { ...(await pairOf(w, tx, from, to)), undo }
}

function standsBy({ reasons }: ConnectionPairResponse): string {
  if (reasons.length === 0) return 'these are not connected'
  return reasons.some((r) => r.how === 'field')
    ? 'this is changed on its own page'
    : 'only a text or another thing connects these'
}

/**
 * Takes a connect or a disconnect back. The steps come from the client, so each is read as a write
 * of its own: only fields that Connect and Disconnect write, only things this workspace has. One
 * whose end is reached already is done.
 */
export async function undo(w: Asking, tx: Tx, steps: readonly UndoStep[]): Promise<void> {
  for (const step of steps) await undoOne(w, tx, step)
}

async function undoOne(w: Asking, tx: Tx, step: UndoStep): Promise<void> {
  if ((step.do === 'why' || step.do === 'unlink') && step.ifStill)
    await assertLineStill(
      tx,
      w.ctx,
      step.relationId,
      step.ifStill,
      step.do === 'why' ? { note: step.note } : {},
    )
  switch (step.do) {
    case 'why':
      await noteRelation(tx, w.ctx, step.relationId, step.note)
      return
    case 'unlink':
      if (await findRelation(tx, w.ctx.workspaceId, step.relationId)) {
        await removeRelation(tx, w.ctx, step.relationId)
      }
      return
    case 'link': {
      const { from, to, relationId: id, note, createdAt } = step
      if (from.type === to.type && from.id === to.id) {
        throw refused('a thing cannot be connected to itself')
      }
      await bothThere(w, tx, from, to)
      await restoreRelation(tx, w.ctx, { id, from, to, note, createdAt: new Date(createdAt) })
      return
    }
    case 'put':
    case 'take': {
      const { holder, value } = step
      const field = w.sources
        .get(holder.type)
        ?.fields?.find((f) => f.field === step.field && f.values.includes(value.type))
      if (!field) throw refused(`${step.field} is not a field that connects these`)
      await bothThere(w, tx, holder, value)
      const mine = await field.held(tx, w.ctx.workspaceId, [holder.id])
      const has = mine.some((h) => h.value === value.id)
      if (step.do === 'take') {
        if (has) await field.take(tx, w, holder.id, value)
        return
      }
      if (has) return
      if (field.one && (mine[0]?.value ?? null) !== step.over) {
        throw new DomainError('conflict', { detail: 'it was changed since' })
      }
      await field.put(tx, w, holder.id, value, step)
    }
  }
}
