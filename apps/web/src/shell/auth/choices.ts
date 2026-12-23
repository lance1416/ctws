import type { MeResponse, UpdateMeBody } from '@ctws/contracts'

/** What an account chooses for itself in one press, shown before the server has it. */
export type Choice = Pick<
  UpdateMeBody,
  | 'timezone'
  | 'theme'
  | 'wrapUpAt'
  | 'singleKeyShortcuts'
  | 'vimKeys'
  | 'outlineShown'
  | 'readableLines'
  | 'sourceView'
>
type Field = keyof Choice
type Sent = { value: Choice[Field]; page: string; at: number; landed: number | null }
type Kept = { account: string; sent: Partial<Record<Field, Sent>> }

const KEY = 'ctws:choices'
/** How long one left unanswered by a page that went is still what the account chose. */
const FRESH_MS = 60_000
/** This page, told from the one before a reload. */
const PAGE = `${performance.timeOrigin}:${Math.random()}`

/** An instant to compare with another, of this page or the one before it: no date is read off it. */
export const instantNow = () => performance.timeOrigin + performance.now()

let account: string | null = null

function read(): Kept['sent'] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null
    return kept && kept.account === account ? kept.sent : {}
  } catch {
    return {}
  }
}

function write(sent: Kept['sent']) {
  if (account === null) return
  try {
    if (Object.keys(sent).length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ account, sent } satisfies Kept))
  } catch {
    // Not kept past this page; the server still has it in a moment.
  }
}

const entries = (sent: Kept['sent']) => Object.entries(sent) as [Field, Sent][]

/**
 * Notes a choice on its way to the server, so an account read before it lands does not put the old
 * one back. The answer says whether it was kept.
 */
export function choiceSent(choice: Choice): (kept: boolean) => void {
  const now = instantNow()
  const sent = read()
  const mine = Object.entries(choice) as [Field, Choice[Field]][]
  for (const [field, value] of mine) sent[field] = { value, page: PAGE, at: now, landed: null }
  write(sent)
  return (kept) => {
    const sent = read()
    for (const [field, value] of mine) {
      const was = sent[field]
      // One chosen since is still on its way.
      if (!was || was.value !== value) continue
      if (kept) was.landed = instantNow()
      else delete sent[field]
    }
    write(sent)
  }
}

/**
 * The account as read, with what was chosen and not yet landed when the read began. `again` is
 * what a page before this one sent and never heard of: it is sent once more.
 */
export function withChoices(
  me: MeResponse,
  readFrom: number,
): { me: MeResponse; again: Choice | null } {
  account = me.id
  const sent = read()
  const over: Record<string, unknown> = {}
  const again: Record<string, unknown> = {}
  const now = instantNow()
  for (const [field, s] of entries(sent)) {
    if (s.landed === null ? now - s.at > FRESH_MS : s.landed < readFrom) {
      delete sent[field]
      continue
    }
    over[field] = s.value
    if (s.landed === null && s.page !== PAGE) again[field] = s.value
  }
  write(sent)
  return {
    me: { ...me, ...over } as MeResponse,
    again: Object.keys(again).length > 0 ? (again as Choice) : null,
  }
}
