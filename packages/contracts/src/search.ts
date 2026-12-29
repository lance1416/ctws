import { z } from 'zod'
import { foundThing } from './link'
import { objectId } from './id'
import { objectType } from './object'
import { pageInfo, pageQuery } from './page'

/** Matches one search page holds at most; a search is retyped rather than scrolled. */
export const SEARCH_LIMIT = 50

/** One box feeds every module, so the bound is shared. Blank would match every row. */
const searchText = z.string().trim().min(1).max(200)

/** A search of one collection, `?q=`, a page of `fallback` matches unless it asks for another. */
export const searchQueryOf = (fallback: number) =>
  z.object({ q: searchText, ...pageQuery(SEARCH_LIMIT, fallback) }).strict()

/** "All" shows this many of each kind; the rest are a tab away. */
export const SEARCH_GROUP = 5

/**
 * Everything at once (`GET /search`): every kind's first few and how many there are; or,
 * with `kind`, that kind alone a page at a time. Empty text is every row, most likely first.
 */
export const searchEverythingQuery = z
  .object({
    q: z.string().trim().max(200),
    kind: objectType.optional(),
    /**
     * What this person opened lately, newest first, comma-separated: among equally good matches
     * these come first. The browser keeps the list; the server only orders by it.
     */
    recent: z
      .string()
      .transform((s) => s.split(',').filter(Boolean))
      .pipe(z.array(objectId).max(20))
      .optional(),
    /**
     * Search what is written on things too (notes, a meeting's place), every name first. The
     * search box asks with it; `@` and the other pickers go by name.
     */
    notes: z.literal('true').optional(),
    ...pageQuery(SEARCH_LIMIT, 30),
  })
  .strict()

export const searchEverythingResponse = z.object({
  /** Kind by kind, in the fixed order, each with its total; a kind with none left out. */
  groups: z.array(
    z.object({ type: objectType, total: z.number().int(), items: z.array(foundThing) }),
  ),
  /** With `kind`, where its next page starts. */
  page: pageInfo.nullable(),
})
export type SearchEverythingResponse = z.infer<typeof searchEverythingResponse>
