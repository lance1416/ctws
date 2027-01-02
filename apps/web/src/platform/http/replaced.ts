import { sameJson } from '../forms/kept'
import { ApiError } from './api'
import { space } from './space'

/**
 * What the server had of a field just before this page last wrote it, and what the write left there.
 * In a team the page can show an older value than that, and would put it back over somebody's
 * change. `unanswered`: whether the write went through is not known.
 */
type Last = { made: unknown; was: unknown } | { unanswered: unknown }
const last = new Map<string, Map<string, Last>>()

const fieldsOf = (thing: string) => {
  const fields = last.get(thing) ?? new Map<string, Last>()
  last.set(thing, fields)
  return fields
}

/** Keeps what a write found in the place of what it made, by field. */
export function keepReplaced(thing: string, made: object, was: object): void {
  const fields = fieldsOf(thing)
  for (const [field, value] of Object.entries(was))
    fields.set(field, { made: (made as Record<string, unknown>)[field], was: value })
}

/** Writes `sent`, and keeps what the answer says it replaced, for an Undo. */
export async function keepingReplaced<A extends { replaced?: object | undefined }>(
  thing: string,
  sent: object,
  send: () => Promise<A>,
  /** What it left, where that is not what was sent. */
  madeOf: (answer: A) => object = () => ({}),
): Promise<A> {
  if (!space.team) return send()
  const fields = fieldsOf(thing)
  const isAgain = (field: string, value: unknown) => {
    const before = fields.get(field)
    return before !== undefined && 'unanswered' in before && sameJson(before.unanswered, value)
  }
  const again = new Set(
    Object.entries(sent).flatMap(([field, value]) => (isAgain(field, value) ? [field] : [])),
  )
  for (const [field, value] of Object.entries(sent)) fields.set(field, { unanswered: value })
  const forget = () => Object.keys(sent).forEach((field) => fields.delete(field))
  try {
    const answer = await send()
    forget()
    const was = Object.entries(answer.replaced ?? {}).filter(
      // The first try had gone through: this one replaced only that.
      ([field, value]) =>
        !(again.has(field) && sameJson(value, (sent as Record<string, unknown>)[field])),
    )
    keepReplaced(thing, { ...sent, ...madeOf(answer) }, Object.fromEntries(was))
    return answer
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) forget()
    throw e
  }
}

/** The write of an Undo, with what its own action replaced where that is known. */
export function asReplaced<B extends object & { ifStill?: object | undefined }>(
  thing: string,
  body: B,
): B {
  const fields = last.get(thing)
  const left = Object.entries(body.ifStill ?? {})
  if (!fields || left.length === 0) return body
  const was = left.flatMap(([field, value]) => {
    const one = fields.get(field)
    return field in body && one && 'was' in one && sameJson(one.made, value)
      ? [[field, one.was] as const]
      : []
  })
  return { ...body, ...Object.fromEntries(was) }
}
