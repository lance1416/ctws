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
import { choiceSent, instantNow, withChoices, type Choice } from './choices'
import { accountShown, ApiError, call } from '../../platform/http/api'
import { setVimKeys } from '../../platform/editor/vim'
import { draftsAre } from '../../platform/ui/drafts'
import { applyTheme, readTheme } from '../../platform/ui/theme'
import { setShortcutsEnabled } from '../../platform/keyboard/enabled'
import { browserZone, ymd } from '../../platform/time/dates'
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
        // A pinned server (acceptance, UAT) says what the present is; every date follows it.
        // Otherwise the browser's own clock is the present.
        if (me.clockPinned) setServerNow(me.now)
        // Single keys on or off is the account's; the keyboard reads this copy of it.
        setShortcutsEnabled(me.singleKeyShortcuts)
        // So are vim's keys in the editor.
        setVimKeys(me.vimKeys)
        // And the theme, once the account has one; until then this browser's stands.
        if (me.theme) applyTheme(me.theme)
        return me
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    retry: false,
  })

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

/** Single keys on or off, kept with the account: at once here, then on the server. */
export function useSetSingleKeys() {
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: (on: boolean) => saveChoice({ singleKeyShortcuts: on }),
    // Nothing else reads it: the account comes back in the answer.
    meta: { refresh: false },
    onSuccess: (me) => keepAnswer(qc, me),
    // Not kept: the account says what it still is.
    onError: () => void qc.invalidateQueries({ queryKey: meKey }),
  })
  // Said at once, before the press's render: the switch is drawn from it.
  return (on: boolean, saved?: () => void) => {
    setShortcutsEnabled(on)
    save.mutate(on, { onSuccess: () => saved?.() })
  }
}

/** Vim's keys in the editor on or off, kept with the account: at once here, then saved. */
export function useSetVimKeys() {
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: (on: boolean) => saveChoice({ vimKeys: on }),
    meta: { refresh: false },
    onSuccess: (me) => keepAnswer(qc, me),
    onError: () => void qc.invalidateQueries({ queryKey: meKey }),
  })
  return (on: boolean, saved?: () => void) => {
    setVimKeys(on)
    save.mutate(on, { onSuccess: () => saved?.() })
  }
}

/** The account's choices for how a note is laid out. */
type NoteChoice = 'outlineShown' | 'readableLines' | 'sourceView'

/** As the account was made: an outline beside, the full width, the note drawn. */
const UNCHOSEN: Record<NoteChoice, boolean> = {
  outlineShown: true,
  readableLines: false,
  sourceView: false,
}

/**
 * One of those choices and its switch, kept with the account: the page takes it at once, then the
 * server; a write that fails puts back what the account still says.
 */
export function useNoteChoice(
  name: NoteChoice,
): [boolean, (on: boolean, saved?: () => void) => void] {
  const qc = useQueryClient()
  const me = useMe()
  const save = useMutation({
    mutationFn: (on: boolean) => saveChoice({ [name]: on }),
    meta: { refresh: false },
    onSuccess: (next) => keepAnswer(qc, next),
    onError: () => void qc.invalidateQueries({ queryKey: meKey }),
  })
  const on = me.data?.[name] ?? UNCHOSEN[name]
  return [
    on,
    (next: boolean, saved?: () => void) => {
      qc.setQueryData<MeResponse | null>(meKey, (was) => (was ? { ...was, [name]: next } : was))
      save.mutate(next, { onSuccess: () => saved?.() })
    },
  ]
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
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: (theme: Theme) => saveChoice({ theme }),
    meta: { refresh: false },
    onSuccess: (me) => keepAnswer(qc, me),
    onError: () => void qc.invalidateQueries({ queryKey: meKey }),
  })
  return (theme: Theme, saved?: () => void) => {
    applyTheme(theme)
    qc.setQueryData<MeResponse | null>(meKey, (was) => (was ? { ...was, theme } : was))
    save.mutate(theme, { onSuccess: () => saved?.() })
  }
}

/** When Today starts to offer the wrap-up, `HH:mm`, or null for never; and what sets it. */
export function useWrapUpAt(): [string | null, (at: string | null, saved?: () => void) => void] {
  const qc = useQueryClient()
  const me = useMe()
  const save = useMutation({
    mutationFn: (wrapUpAt: string | null) => saveChoice({ wrapUpAt }),
    meta: { refresh: false },
    onSuccess: (next) => keepAnswer(qc, next),
    onError: () => void qc.invalidateQueries({ queryKey: meKey }),
  })
  return [
    me.data?.wrapUpAt ?? null,
    (wrapUpAt, saved) => {
      qc.setQueryData<MeResponse | null>(meKey, (was) => (was ? { ...was, wrapUpAt } : was))
      save.mutate(wrapUpAt, { onSuccess: () => saved?.() })
    },
  ]
}

/**
 * An account that has never chosen a theme takes the one this browser shows, once: nobody's
 * choice is changed by the upgrade, and from then on the account's is the one that counts.
 */
export function useAdoptBrowserTheme() {
  const me = useMe().data
  const setTheme = useSetTheme()
  const unchosen = me !== undefined && me !== null && me.theme === null ? me.id : null
  useEffect(() => {
    if (unchosen === null || adopted.has(unchosen)) return
    adopted.add(unchosen)
    setTheme(readTheme())
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setTheme is new each render.
  }, [unchosen])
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
