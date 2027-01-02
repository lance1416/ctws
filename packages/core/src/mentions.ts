import { idFrom, OBJECT_TYPES, type ObjectType, type UserId, userId } from '@ctws/contracts'
import { codeIn } from './code'

/**
 * An @-mention in Markdown text: an ordinary link whose address names a thing by type
 * and id, `[@Mira Chen](ctws://person/<uuid>)`. Writing it as a link keeps the Markdown pipeline
 * as it is and reads plainly as text; the name inside the brackets is what was typed, and does
 * not follow a later rename, as in Bear or Obsidian.
 */
export type Mention = {
  type: ObjectType
  id: string
  /** The sentence the mention sits in, trimmed; the far end's page shows it. */
  excerpt: string
}

/** The most of a sentence an excerpt keeps. */
const EXCERPT_MAX = 200

const TYPES = OBJECT_TYPES.join('|')
/** A bracket that opens a link: none with a `\` before it, itself not one of a pair. */
export const OPEN = String.raw`(?<!(?<!\\)(?:\\\\)*\\)\[`
/** The words of a link: no bracket without a `\` before it, so no two links read the same words. */
export const WORDS = String.raw`(?:\\.|[^[\]\\\n])+`
/** What is between a link's round brackets: no other link's start. */
export const ADDRESS = String.raw`[^)\s[]+`
const MENTION = new RegExp(
  String.raw`${OPEN}@${WORDS}\]\(ctws://(${TYPES})/([0-9a-fA-F-]{36})\)`,
  'g',
)

/**
 * Where one sentence ends and the next begins: a full stop in either script, or a line. A Latin
 * full stop ends a sentence only before a space or the end, and not after a common abbreviation,
 * so "Mr. Smith" stays in one piece.
 */
const SENTENCE_END =
  /(?<=[。．!?！？\n])|(?<=\.(?<!\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|No)\.)(?<!\b[A-Za-z]\.))(?=\s|$)/

/** A Markdown link, a mention included, and one an excerpt's cut has left without its end. */
const LINK = new RegExp(String.raw`${OPEN}(${WORDS})\]\(${ADDRESS}\)`, 'g')
const CUT_LINK = new RegExp(String.raw`${OPEN}(${WORDS})\]\((?:${ADDRESS})?$`)

/**
 * A name as a mention's words, a `\` before each bracket in it, and before what two of in a
 * paragraph make code or a formula of; and those words as the name reads.
 */
export const asLinkWords = (name: string): string => name.replace(/[\\[\]`$]/g, '\\$&')
export const fromLinkWords = (words: string): string => words.replace(/\\([\\[\]`$])/g, '$1')

/**
 * Text with Markdown links in it as it reads: each link, a mention included, as its words. An
 * excerpt then says "Ask @Mira Chen which questions came up", never an address.
 */
export const linkWords = (text: string): string => {
  const read = (_: string, words: string) => fromLinkWords(words)
  return text.replace(LINK, read).replace(CUT_LINK, read)
}

/** The address of a mention of `thing`, for the editor to insert. */
export const mentionAddress = (type: ObjectType, id: string): string => `ctws://${type}/${id}`

/** A mention of `thing` by `name`, as text stores it. */
export const mentionLink = (type: ObjectType, id: string, name: string): string =>
  `[@${asLinkWords(name)}](${mentionAddress(type, id)})`

const MEMBER = /^ctws:\/\/member\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i

/**
 * A member of a team by `name`, as text stores them. A member is no thing with a page, so this is
 * no mention: nothing is related by it and nobody is told. The name stays when the person leaves.
 */
export const memberMention = (name: string, id: UserId): string =>
  `[@${asLinkWords(name)}](${memberAddress(id)})`

export const memberAddress = (id: UserId): string => `ctws://member/${id}`

/** Whose address `href` is, if it is a member's. */
export function memberIn(href: string | undefined): UserId | null {
  const id = MEMBER.exec(href ?? '')?.[1]
  return id === undefined ? null : idFrom(userId, id)
}

/** The sentences of `text`, as mentions are excerpted: a full stop in either script, or a line. */
export const sentencesOf = (text: string): string[] => text.split(SENTENCE_END)

/**
 * Every mention in `text`, in order, each with the sentence it is in. The same thing mentioned in
 * two sentences is two mentions; mentioned twice in one sentence, one. In code it is only text.
 */
export function mentionsIn(text: string | null | undefined): Mention[] {
  if (!text) return []
  const out: Mention[] = []
  const seen = new Set<string>()
  const code = codeIn(text)
  let passed = 0
  let from = 0
  for (const sentence of sentencesOf(text)) {
    const excerpt = sentence.trim().slice(0, EXCERPT_MAX)
    for (const m of sentence.matchAll(MENTION)) {
      const at = from + m.index
      while (passed < code.length && code[passed]!.end <= at) passed += 1
      if (passed < code.length && code[passed]!.start <= at) continue
      const type = m[1] as ObjectType
      const id = m[2]!.toLowerCase()
      const key = `${type}:${id}:${excerpt}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ type, id, excerpt })
    }
    from += sentence.length
  }
  return out
}
