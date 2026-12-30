import { sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

// `!` rather than `\`: a backslash also escapes inside string literals under some server settings.
export const LIKE_ESCAPE = '!'

/** A case-insensitive containment pattern with LIKE's wildcards escaped. */
export function likePattern(query: string): string {
  const escaped = query.replace(/[!%_]/g, (c) => LIKE_ESCAPE + c)
  return `%${escaped}%`
}

/**
 * How well `title` answers `query`: 0 when it starts with it, 1 when one of its words
 * does, 2 when it only has it inside. `alsoStarts`, when given, counts as a start too (an alias).
 */
export function matchTier(title: SQL | AnyPgColumn, query: string, alsoStarts?: SQL): SQL {
  const escaped = query.replace(/[!%_]/g, (c) => LIKE_ESCAPE + c)
  const start = sql`${title} ilike ${`${escaped}%`} escape ${LIKE_ESCAPE}`
  const word = sql`${title} ilike ${`% ${escaped}%`} escape ${LIKE_ESCAPE}`
  return sql`case when ${alsoStarts ? sql`(${start} or ${alsoStarts})` : start} then 0
    when ${word} then 1 else 2 end`
}

/** Whether some value of `column` starts with `query`, case aside: for `matchTier`'s alias. */
export function startsWith(column: string, query: string): SQL {
  const escaped = query.replace(/[!%_]/g, (c) => LIKE_ESCAPE + c)
  const name = sql.join(column.split('.').map(ident), sql`.`)
  return sql`${name} ilike ${`${escaped}%`} escape ${LIKE_ESCAPE}`
}

/** `<column> ilike <pattern>` for each column, OR-ed. A column may be table-qualified. */
export function textMatches(columns: readonly string[], query: string): SQL {
  const pattern = likePattern(query)
  const clauses = columns.map((column) => {
    const name = sql.join(column.split('.').map(ident), sql`.`)
    return sql`${name} ilike ${pattern} escape ${LIKE_ESCAPE}`
  })
  return clauses.length === 1 ? clauses[0]! : sql`(${sql.join(clauses, sql` or `)})`
}

/**
 * Where a Markdown link, a mention included, turns from its words to its address. Taking these
 * out, and every `[`, leaves the words; matching the whole link and keeping its words reads the
 * same and takes six times as long over a large account.
 */
const LINK_ADDRESS = String.raw`\]\([^)[:space:]]*\)`
/** A link's address, and a `[` that starts no mention. */
const UNREAD = String.raw`${LINK_ADDRESS}|\[(?!@)`

/**
 * Marks that stand between or in words and are not read: of bold, code, an escape, a link, and the
 * `@` a mention starts with, which is drawn as the name alone.
 */
const MARK = String.raw`(?:[*_~\x60\\]|\[@?|\]\([^)[:space:]]*\))*`
/** The start of a line, up to its words: a quote's, a table's, a heading's, an item's, a box. */
const LINE_START = String.raw`\n[-:|>[:blank:]]*(?:(?:#{1,6}|[*+]|\d+[.)])[[:blank:]])?[[:blank:]]*(?:\[[ xX]\][[:blank:]])?`
/** A space as read: also the end of a line, or a side of a table's cell, with the marks at it. */
const GAP = String.raw`${MARK}(?:${LINE_START}|[[:space:]|])(?:${LINE_START}|[[:space:]|*_~\x60\\]|\[@?|\]\([^)[:space:]]*\))*`

/** A letter of a script that puts no spaces between its words, so a mark may stand by any. */
const LONE = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]`
const RUN = String.raw`(?:(?!${LONE})[\p{L}\p{N}\p{M}])+`
const PIECES = new RegExp(String.raw`${RUN}|\s+|[\s\S]`, 'gu')
const RUNS = new RegExp(RUN, 'gu')

/** `query` as a regular expression that finds it whatever marks stand among its words. */
const asRead = (query: string): string =>
  (query.trim().match(PIECES) ?? [])
    .map((piece) =>
      /^\s/.test(piece) ? null : /^[\p{L}\p{N}\p{M}]/u.test(piece) ? piece : `\\${piece}`,
    )
    .reduce<string>((all, piece, i, pieces) => {
      if (piece === null) return all + GAP
      return all + (i > 0 && pieces[i - 1] !== null ? MARK : '') + piece
    }, '')

/**
 * Whether this Markdown has `query` as it is read: a phrase is found through the marks and links
 * among its words, and an address never is. A word is looked for as stored first, which keeps the
 * reading to the few rows that can answer. With `orStored`, Markdown that has `query` as it is
 * stored matches too, in an address or with its marks.
 */
export function wordsMatch(markdown: SQL, query: string, orStored = false): SQL {
  // Without `[`, which is a mark here, so words typed with one are still found.
  const words = query.replaceAll('[', '').trim()
  const has = (text: string) => sql`${markdown} ilike ${likePattern(text)} escape ${LIKE_ESCAPE}`
  const read = sql`replace(regexp_replace(${markdown}, ${LINK_ADDRESS}, '', 'g'), '[', '')`
  // The same, with the `[@` of each mention left for the expression to read.
  const unaddressed = sql`regexp_replace(${markdown}, ${UNREAD}, '', 'g')`
  const isPhrase = /\s/.test(words)
  // No address has a space in it, so only a query without one is kept from them by taking them out.
  const reads =
    isPhrase || (words.match(PIECES) ?? []).length > 1
      ? sql`${isPhrase ? markdown : unaddressed} ~* ${asRead(words)}`
      : sql`${read} ilike ${likePattern(words)} escape ${LIKE_ESCAPE}`
  // The longest are the fewest rows'; each more is one more reading of a row that has them all.
  const holds = [...new Set(words.match(RUNS) ?? [])]
    .sort((a, b) => b.length - a.length)
    .slice(0, 3)
    .map(has)
  const only = (when: SQL[], then: SQL) =>
    when.length === 0
      ? then
      : sql`case when ${sql.join(when, sql` and `)} then ${then} else false end`
  if (!orStored) return only(holds, reads)
  return only(holds.slice(0, 1), sql`(${has(query)} or ${only(holds.slice(1), reads)})`)
}

/** Whether one of these columns says `query`: as it is stored, an address too, or as it is read. */
export const saysMatch = (columns: readonly string[], query: string): SQL =>
  // One plain word reads as it is stored.
  /^[a-z0-9]*$/i.test(query)
    ? textMatches(columns, query)
    : sql`(${sql.join(
        columns.map((c) => wordsMatch(sql.join(c.split('.').map(ident), sql`.`), query, true)),
        sql` or `,
      )})`

/** `wordsMatch` for any of these columns. */
export const writtenMatches = (columns: readonly string[], query: string): SQL =>
  sql`(${sql.join(
    columns.map((c) => wordsMatch(sql.join(c.split('.').map(ident), sql`.`), query)),
    sql` or `,
  )})`

/** Any of these ids, sent as one value: a list of thousands costs a query no more to read. */
export const anyOf = (ids: readonly string[]): SQL => sql`any(${sql.param([...ids])}::uuid[])`

/** A table alias or column name interpolated raw, so it must be a plain lower-case identifier. */
export function ident(name: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`not an identifier: ${name}`)
  return sql.raw(name)
}

const MAX_CAUSE_DEPTH = 5

/**
 * An error and its `cause`s, capped so a cycle cannot loop. drizzle wraps the driver error, so
 * the Postgres SQLSTATE sits on a `cause`.
 */
export function causeChain(error: unknown): { code?: unknown; cause?: unknown }[] {
  const chain: { code?: unknown; cause?: unknown }[] = []
  let current = error
  while (chain.length < MAX_CAUSE_DEPTH && typeof current === 'object' && current !== null) {
    const link = current as { code?: unknown; cause?: unknown }
    chain.push(link)
    current = link.cause
  }
  return chain
}

/** A unique violation (SQLSTATE 23505) anywhere in the cause chain. */
export const isUniqueViolation = (error: unknown): boolean =>
  causeChain(error).some((e) => e.code === '23505')

/** A CHECK constraint violation (SQLSTATE 23514) anywhere in the cause chain. */
export const isCheckViolation = (error: unknown): boolean =>
  causeChain(error).some((e) => e.code === '23514')

/**
 * Values from a contract's list as SQL literals, comma-separated: what goes between the brackets
 * of an `in (...)`. Only for values the code names, never for input, which goes as a parameter.
 */
export const sqlValues = (values: readonly (string | number)[]): SQL =>
  sql.join(
    values.map((v) => sql.raw(typeof v === 'number' ? String(v) : `'${v.replaceAll("'", "''")}'`)),
    sql`, `,
  )

/** `<column> in (...)` over a contract's list; CHECK constraints need literals, not parameters. */
export const inList = (column: AnyPgColumn, values: readonly (string | number)[]): SQL =>
  sql`${column} in (${sqlValues(values)})`
