import {
  api,
  type MeResponse,
  noteExistsProblem,
  type NoteId,
  type ObjectType,
} from '@ctws/contracts'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { ApiError, call, OutdatedPageError, outlives } from '../../platform/http/api'
import { useLeaving } from '../../platform/http/leaving'
import { refusalText, retryOnce } from '../../platform/http/retry'
import {
  type DraftState,
  type NoteDraft,
  NoteDrafts,
  type NoteHost,
  type Written,
} from '../../platform/notes/noteDrafts'
import { canRetry, saveFailedText } from '../../platform/notes/SaveFailed'
import { useUndo } from '../../platform/ui/undo'
import { meKey } from '../auth/useMe'

const Drafts = createContext<NoteDrafts | null>(null)

/** As any other write: what reads notes is read again once it has landed. */
export const written = <N extends Written | null>(
  qc: QueryClient,
  changes: ObjectType[],
  write: () => Promise<N>,
): Promise<N> =>
  qc
    .getMutationCache()
    .build(qc, { mutationFn: write, meta: { changes, ownsError: true } })
    .execute(undefined)
const NOTES: ObjectType[] = ['note', 'meeting']

/** Said once, until closed: what was written is neither shown to this account nor saved in it. */
const LOST = 'Account changed. Your unsaved note was lost.'

/** Holds the notes being written, over every page, so what is typed outlives the page it is on. */
export function NoteDraftsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const say = useUndo()
  const [drafts] = useState(
    () =>
      new NoteDrafts({
        patch: (id, body, how) =>
          written(qc, NOTES, () => call(api.notes.update, { params: { id }, body }, how)),
        make: (create) =>
          written(qc, NOTES, create).catch((e: unknown) => {
            // Refused as another account's: this tab has not read the change yet, and does now.
            if (e instanceof ApiError && e.type === 'urn:ctws:problem:other-account')
              void qc.invalidateQueries({ queryKey: meKey })
            throw e
          }),
        isRefusal: (e) =>
          e instanceof OutdatedPageError || (e instanceof ApiError && !retryOnce(0, e)),
        isMissing: (e) => e instanceof ApiError && e.status === 404,
        madeElsewhere: (e) =>
          (e instanceof ApiError && noteExistsProblem.safeParse(e.problem).data?.note) || null,
        outlives,
        isOffline: () => navigator.onLine === false,
        // A refusal by the server did nothing. A gateway that gave up waiting, a line that dropped
        // and an answer this page cannot read say nothing of what was done.
        mayHaveLanded: (e, offline) =>
          e instanceof ApiError
            ? e.status >= 500 || e.status === 408
            : e instanceof OutdatedPageError || !offline,
        failed: (error, retry) => say.failed(retry, refusalText(error)),
        after: (ms, run) => {
          const timer = setTimeout(run, ms)
          return () => clearTimeout(timer)
        },
      }),
  )
  useLeaving(() => drafts.leave())
  useEffect(() => {
    const back = () => drafts.retry()
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [drafts])
  const standing = useSyncExternalStore(drafts.subscribe, () => drafts.standing())
  const why = useSyncExternalStore(
    drafts.subscribe,
    () => standing && saveFailedText(standing.state),
  )
  // Words that would go with the page: the browser asks first.
  const unsaved = useSyncExternalStore(drafts.subscribe, () => drafts.hasUnsaved())
  useEffect(() => {
    if (!unsaved) return
    const ask = (e: BeforeUnloadEvent) => {
      if (drafts.wouldLose()) e.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [drafts, unsaved])
  const [lost, setLost] = useState(false)
  useEffect(() => {
    if (lost) return say.stand({ said: LOST, retry: null, close: () => setLost(false) })
    say.stand(
      standing && {
        said: why,
        retry: canRetry(standing.state) ? () => drafts.flush(standing, { again: true }) : null,
        close: () => drafts.dismiss(standing),
      },
    )
  }, [drafts, say, standing, why, lost])
  // Learned as the answer comes, before a page is drawn from it: no editor opens on the notes of
  // whoever was signed in before.
  useEffect(() => {
    const learn = () => {
      const me = qc.getQueryData<MeResponse | null>(meKey)
      if (me === undefined) return
      if (me === null) return drafts.signedOut()
      const hadUnsaved = drafts.hasUnsaved()
      if (!drafts.signedIn(me.id)) return
      // Changed in another tab: what was read here is the other account's.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] })
      if (hadUnsaved) setLost(true)
    }
    learn()
    return qc.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.query.queryKey[0] === meKey[0]) learn()
    })
  }, [drafts, qc])
  return <Drafts.Provider value={drafts}>{children}</Drafts.Provider>
}

export function useNoteDrafts(): NoteDrafts {
  const drafts = useContext(Drafts)
  if (!drafts) throw new Error('useNoteDrafts outside NoteDraftsProvider')
  return drafts
}

/** After a composition ends, until the editor has read its last letters. */
const COMPOSED_AFTER_MS = 100

/** Whether an IME composes anywhere on the page. */
function useComposingNow(): boolean {
  const [composing, setComposing] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = () => {
      clearTimeout(timer)
      setComposing(true)
    }
    const end = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setComposing(false), COMPOSED_AFTER_MS)
    }
    document.addEventListener('compositionstart', start)
    document.addEventListener('compositionend', end)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('compositionstart', start)
      document.removeEventListener('compositionend', end)
    }
  }, [])
  return composing
}

/**
 * The note an editor writes: its draft and what it holds now, for as long as the editor shows.
 * Read again and changed elsewhere (another tab or device, a mention renamed), it is taken in
 * here, but never over words not yet saved.
 */
export function useNoteDraft<N extends Written>(
  note: N | null,
  key: string,
  host: NoteHost<N>,
): [NoteDraft, DraftState] {
  const drafts = useNoteDrafts()
  const [draft, setDraft] = useState(() => drafts.take(note, key, host))
  const state = useSyncExternalStore(drafts.subscribe, () => draft.state)
  // Let go under the editor, as another account signs in: nothing written in it would be saved.
  const current = drafts.current(draft, note, key, host)
  if (current !== draft) setDraft(current)
  // Kept as the page last drew it, and still there once the page is not.
  useEffect(() => drafts.hosted(draft, host))
  useEffect(() => {
    drafts.opened(draft)
    return () => drafts.closed(draft)
  }, [drafts, draft])
  const composing = useComposingNow()
  useEffect(() => drafts.composes(draft, composing), [drafts, draft, composing])
  const read = 'patch' in host ? host.read : undefined
  // A save on its way may have made what was read as gone: looked at again as it ends.
  const sending = read !== undefined && state.sending !== null
  useEffect(() => {
    const now = read ? read() : note
    if (now) drafts.reread(draft, now)
    else if (read && now === null) drafts.goneElsewhere(draft)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the note is read again only.
  }, [draft, note?.id, note?.title, note?.body, note?.updatedAt, sending, composing])
  return [draft, state]
}

/** What is written and not yet saved for a note that is only read here; null when nothing is. */
export function useUnsavedNote(
  id: NoteId | null,
  key: string,
): { state: DraftState; retry: () => void } | null {
  const drafts = useNoteDrafts()
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.find(id, key))
  const state = useSyncExternalStore(drafts.subscribe, () => draft?.state)
  return draft && state ? { state, retry: () => drafts.flush(draft, { again: true }) } : null
}
