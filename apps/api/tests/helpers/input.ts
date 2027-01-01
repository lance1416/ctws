import { randomUUID } from 'node:crypto'
import { api, type Endpoint } from '@ctws/contracts'
import { z } from 'zod'

type Schema = {
  type?: string
  const?: unknown
  enum?: unknown[]
  anyOf?: Schema[]
  oneOf?: Schema[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  minItems?: number
  minimum?: number
  pattern?: string
  format?: string
}

/** Texts to try where a schema takes only some: the first that its pattern or format takes. */
const TEXTS = ['2026-12-28', '2026-12-28T09:00', '2026-12-28T09:00:00Z', 'someone@example.com']

/** One that the schema takes; where it takes any, the name of a time zone, which some must be. */
function textFor({ format, pattern }: Schema): string {
  // Another each time: some inputs refuse the same thing twice.
  if (format === 'uuid') return randomUUID()
  if (format === 'uri') return 'https://example.com/'
  return (pattern && TEXTS.find((text) => new RegExp(pattern).test(text))) || 'UTC'
}

/** A value of the schema: an object has the fields that it needs, and those in `more`. */
function valueFor(schema: Schema, more: string[] = []): unknown {
  if ('const' in schema) return schema.const
  if (schema.enum) return schema.enum[0]
  const choice = schema.anyOf ?? schema.oneOf
  if (choice) return valueFor(choice[0]!)
  if (schema.type === 'object') {
    const fields = [...(schema.required ?? []), ...more]
    return Object.fromEntries(fields.map((key) => [key, valueFor(schema.properties![key]!)]))
  }
  if (schema.type === 'array') {
    return Array.from({ length: schema.minItems ?? 0 }, () => valueFor(schema.items!))
  }
  if (schema.type === 'boolean') return true
  if (schema.type === 'integer' || schema.type === 'number') return schema.minimum ?? 1
  return textFor(schema)
}

/** The inputs with a rule that the schema's shape does not say. */
const BY_HAND = new Map<z.ZodType, object>([
  [api.people.addChannel.body, { kind: 'phone', value: '+44 20 7946 0000' }],
  [api.communication.suggestThread.query, { subject: 'Keys', parties: `person:${randomUUID()}` }],
  [
    api.communication.create.body,
    { direction: 'sent', channel: 'call', parties: [{ type: 'person', id: randomUUID() }] },
  ],
])

/** Something that the schema takes; a patch that may not be empty gets one field. */
function inputFor(schema: z.ZodType): object {
  const byHand = BY_HAND.get(schema)
  if (byHand) return byHand
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Schema
  const tries = [[], ...Object.keys(json.properties ?? {}).map((key) => [key])]
  const found = tries
    .map((more) => valueFor(json, more))
    .find((value) => schema.safeParse(value).success)
  if (!found) throw new Error(`no input found for ${JSON.stringify(json)}`)
  return found
}

/** A request that the endpoint's schemas take, of things that there are not. */
export function requestFor(e: Endpoint): { params: object; query: object; body?: object } {
  return {
    params: e.params ? inputFor(e.params) : {},
    query: e.query ? inputFor(e.query) : {},
    ...(e.body ? { body: inputFor(e.body) } : {}),
  }
}
