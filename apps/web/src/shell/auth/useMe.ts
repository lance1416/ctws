import { api, type MeResponse, type Theme } from '@ctws/contracts'
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { avatarInitials } from '@ctws/core'
import { useEffect } from 'react'
import type { PhotoWrites } from '../photos/Photo'
import { asKept, choiceSent, instantNow, withChoices, type Choice } from './choices'
import { accountShown, ApiError, call, isOtherAccount } from '../../platform/http/api'
import { teamPageIs } from '../../platform/http/outOfTeam'
import { setVimKeys } from '../../platform/editor/vim'
import { draftsAre } from '../../platform/ui/drafts'
import { applyTheme, readTheme } from '../../platform/ui/theme'
import { setShortcutsEnabled } from '../../platform/keyboard/enabled'
import { browserZone, shortDay, ymd } from '../../platform/time/dates'
import { setServerNow } from '../../platform/time/serverClock'
import { useNow } from '../../platform/time/useNow'

/**
 * Whether this server takes a new account, for the front page and the sign-in page. A closed
 * server says no once it has its first account; until the answer is in, the offer reads as closed
 * rather than flashing open.
 */
export function useRegistrationOpen(): boolean {
  const asked = useQuery({
    queryKey: ['auth', 'registration'],
    queryFn: ({ signal }) => call(api.auth.registration, {}, { signal }),
    staleTime: 60_000,
  })
  return asked.data?.open ?? false
}

/** What this browser showed under an account with no theme: a refused one goes back to it. */
let unchosenTheme: Theme = 'system'

/** The page's own copies of what the account chose, for the keyboard, the editor and the scheme. */
function copyToPage({
  singleKeyShortcuts,
  vimKeys,
  theme,
}: Omit<Choice, 'theme'> & { theme?: Theme | null | undefined }): void {
  if (singleKeyShortcuts !== undefined) setShortcutsEnabled(singleKeyShortcuts)
  if (vimKeys !== undefined) setVimKeys(vimKeys)
  // Until the account has a theme, this browser's stands.
  if (theme) applyTheme(theme)
}

/** The signed-in user's key. No write but signing in or out changes what it reads. */
export const meKey = ['me'] as const

/**
 * The signed-in user, or null when there is no valid session. Only a 401 means signed out; any
 * other failure throws, so the shell can say the server is unreachable.
 */
export const meQuery = () =>
  queryOptions<MeResponse | null>({
    queryKey: meKey,
    queryFn: async ({ signal }) => {
      try {
        const readFrom = instantNow()
        const { me, again } = withChoices(await call(api.auth.me, {}, { signal }), readFrom)
        if (again) void saveChoice(again, me.id).catch(() => {})
        draftsAre(me.id)
        teamPageIs(me)
        // A pinned server (acceptance, UAT) says what the present is; every date follows it.
        // Otherwise the browser's own clock is the present.
        if (me.clockPinned) setServerNow(me.now)
        copyToPage(me)
        if (me.theme === null) unchosenTheme = readTheme()
        return me
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    retry: false,
  })

/** How long a press waits to hear who is signed in. */
const WAITS_MS = 3000

/**
 * Reads who is signed in again, or undefined when that cannot be read: with no connection too, where
 * a read would else wait for one, and from a server that does not answer. The press that asked goes
 * on then, and a later answer still reaches the page.
 */
export const readMeNow = (qc: QueryClient) =>
  Promise.race([
    qc.fetchQuery({ ...meQuery(), staleTime: 0, networkMode: 'always' }).catch(() => undefined),
    new Promise<undefined>((r) => setTimeout(r, WAITS_MS)),
  ])

export function useMe() {
  return useQuery(meQuery())
}

/**
 * The account's timezone, which every date helper is given: the server files days in this zone,
 * so the page must word them in it too. The browser's zone only stands in until `me` loads.
 */
export function useTimeZone(): string {
  const me = useMe()
  return me.data?.timezone ?? browserZone()
}

/** Today in the account's zone, `YYYY-MM-DD`, turning at its midnight while the page stays open. */
export function useAccountToday(): string {
  return ymd(useNow(), useTimeZone())
}

/** The day an instant fell on for the account, as `Oct 12`, or `Apr 15, 2027` outside this year. */
export function useDayOf(): (at: string) => string {
  const zone = useTimeZone()
  const today = useAccountToday()
  return (at) => shortDay(ymd(new Date(at), zone), today)
}

/**
 * The account as a write to it answered, put in place of the one the page holds: unless the page
 * holds none by then (signed out while the write was on its way) or another account's.
 */
export function keepAnswer(qc: QueryClient, next: MeResponse): void {
  qc.setQueryData<MeResponse | null>(meKey, (was) => (was?.id === next.id ? next : was))
}

/** The choice sent last: they go one at a time, so two quick ones land as they were made. */
let last: Promise<unknown> = Promise.resolve()

/** A choice kept with the account: the page shows it at once, so it outlives a reload just after. */
export function saveChoice(choice: Choice, account = accountShown()): Promise<MeResponse> {
  const answered = choiceSent(choice)
  const turn = last.then(async () => {
    const from = instantNow()
    try {
      const me = await call(api.auth.updateMe, { body: choice }, { keepalive: true, account })
      answered(true)
      // One made since, still on its way, stays as chosen.
      return withChoices(me, from).me
    } catch (e) {
      answered(false)
      throw e
    }
  })
  last = turn.catch(() => {})
  return turn
}

/** Makes a choice kept with the account: the page has it at once, before the press's render. */
function useChoose() {
  const qc = useQueryClient()
  const show = (choice: Choice) => {
    copyToPage(choice)
    qc.setQueryData<MeResponse | null>(meKey, (was) => was && ({ ...was, ...choice } as MeResponse))
  }
  const save = useMutation({
    mutationFn: (choice: Choice) => saveChoice(choice),
    // Nothing else reads it: the account comes back in the answer.
    meta: { refresh: false },
    onSuccess: (me) => keepAnswer(qc, me),
    onError: (e, choice) => {
      // Not kept: the account says what it still is.
      if (!isOtherAccount(e)) return void qc.invalidateQueries({ queryKey: meKey })
      // Refused as another account's, it is put back here: to read who is signed in would make the
      // page theirs, with the choice still in this browser for them to take and what was said gone.
      const kept = asKept(choice)
      show(kept)
      if (kept.theme === null) applyTheme(unchosenTheme)
    },
  })
  return (choice: Choice, saved?: () => void) => {
    show(choice)
    save.mutate(choice, { onSuccess: () => saved?.() })
  }
}

/** Single keys on or off, kept with the account. */
export function useSetSingleKeys() {
  const choose = useChoose()
  return (on: boolean, saved?: () => void) => choose({ singleKeyShortcuts: on }, saved)
}

/** Vim's keys in the editor on or off, kept with the account. */
export function useSetVimKeys() {
  const choose = useChoose()
  return (on: boolean, saved?: () => void) => choose({ vimKeys: on }, saved)
}

/** The account's choices for how a note is laid out. */
type NoteChoice = 'outlineShown' | 'readableLines' | 'sourceView'

/** As the account was made: an outline beside, the full width, the note drawn. */
const UNCHOSEN: Record<NoteChoice, boolean> = {
  outlineShown: true,
  readableLines: false,
  sourceView: false,
}

/** One of those choices and its switch, kept with the account. */
export function useNoteChoice(
  name: NoteChoice,
): [boolean, (on: boolean, saved?: () => void) => void] {
  const me = useMe()
  const choose = useChoose()
  return [me.data?.[name] ?? UNCHOSEN[name], (on, saved) => choose({ [name]: on }, saved)]
}

/** The three together, as a whole page of writing elsewhere (full screen) takes them. */
export function useNoteChoices() {
  const [outlineShown, setOutlineShown] = useNoteChoice('outlineShown')
  const [readableLines] = useNoteChoice('readableLines')
  const [sourceView, setSourceView] = useNoteChoice('sourceView')
  return { outlineShown, setOutlineShown, readableLines, sourceView, setSourceView }
}

/**
 * Light, dark or the system's, kept with the account: shown at once here, then saved, so every
 * browser signed in to it follows.
 */
export function useSetTheme() {
  const choose = useChoose()
  return (theme: Theme, saved?: () => void) => choose({ theme }, saved)
}

/** When Today starts to offer the wrap-up, `HH:mm`, or null for never; and what sets it. */
export function useWrapUpAt(): [string | null, (at: string | null, saved?: () => void) => void] {
  const me = useMe()
  const choose = useChoose()
  return [me.data?.wrapUpAt ?? null, (wrapUpAt, saved) => choose({ wrapUpAt }, saved)]
}

/**
 * An account that has never chosen a theme takes the one this browser shows, once: nobody's
 * choice is changed by the upgrade, and from then on the account's is the one that counts.
 */
export function useAdoptBrowserTheme() {
  const qc = useQueryClient()
  const me = useMe().data
  const unchosen = me !== undefined && me !== null && me.theme === null ? me.id : null
  useEffect(() => {
    if (unchosen === null || adopted.has(unchosen)) return
    adopted.add(unchosen)
    // Nobody pressed anything: it is not said when it fails, nor clears what is said of a press.
    void saveChoice({ theme: readTheme() }, unchosen).then(
      (next) => keepAnswer(qc, next),
      () => {},
    )
  }, [unchosen, qc])
}

/**
 * The accounts this page has written a theme for: the account read again before the write lands
 * still says it has none, and is not written twice.
 */
const adopted = new Set<string>()

/** The letters that stand in for the account's photo: from its name, or its email's first. */
export function initialsOf(me: MeResponse): string {
  if (me.name === null) return me.email.slice(0, 1).toLocaleUpperCase()
  return avatarInitials({ givenName: me.givenName ?? '', familyName: me.familyName })
}

/** The account's own photo, set, taken off and put back; each read back into the account. */
export function useMyPhotoWrites(): PhotoWrites {
  const qc = useQueryClient()
  const fresh = () => qc.invalidateQueries({ queryKey: meKey })
  return {
    set: (file, crop) => call(api.photos.setMine, { query: crop }, { file }).then(fresh),
    remove: () => call(api.photos.removeMine).then(async (r) => (await fresh(), r)),
    restore: (undoToken) => call(api.photos.restoreMine, { body: { undoToken } }).then(fresh),
  }
}
