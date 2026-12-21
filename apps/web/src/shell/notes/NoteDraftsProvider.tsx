import { api, type NoteId, type NoteResponse } from '@ctws/contracts'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { ApiError, call, OutdatedPageError } from '../../platform/http/api'
import { useLeaving } from '../../platform/http/leaving'
import { refusalText, retryOnce } from '../../platform/http/retry'
import {
  type DraftState,
  type NoteDraft,
  NoteDrafts,
  type NoteHost,
} from '../../platform/notes/noteDrafts'
import { useUndo } from '../../platform/ui/undo'

const Drafts = createContext<NoteDrafts | null>(null)

/** As any other write: what reads notes is read again once it has landed. */
const written = (qc: QueryClient, write: () => Promise<NoteResponse>) =>
  qc
    .getMutationCache()
    .build(qc, { mutationFn: write, meta: { changes: ['note', 'meeting'], ownsError: true } })
    .execute(undefined)

/** Holds the notes being written, over every page, so what is typed outlives the page it is on. */
export function NoteDraftsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const say = useUndo()
  const [drafts] = useState(
    () =>
      new NoteDrafts({
        patch: (id, body, how) =>
          written(qc, () => call(api.notes.update, { params: { id }, body }, how)),
        make: (create) => written(qc, create),
        isRefusal: (e) =>
          e instanceof OutdatedPageError || (e instanceof ApiError && !retryOnce(0, e)),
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
  useLeaving((going) => drafts.leave(going))
  useEffect(() => {
    const back = () => drafts.retry()
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [drafts])
  return <Drafts.Provider value={drafts}>{children}</Drafts.Provider>
}

export function useNoteDrafts(): NoteDrafts {
  const drafts = useContext(Drafts)
  if (!drafts) throw new Error('useNoteDrafts outside NoteDraftsProvider')
  return drafts
}

/** The note an editor writes: its draft and what it holds now, for as long as the editor shows. */
export function useNoteDraft(
  note: NoteResponse | null,
  key: string,
  host: NoteHost,
): [NoteDraft, DraftState] {
  const drafts = useNoteDrafts()
  const [draft] = useState(() => drafts.take(note, key, host))
  const state = useSyncExternalStore(drafts.subscribe, () => draft.state)
  // Kept as the page last drew it, and still there once the page is not.
  useEffect(() => drafts.hosted(draft, host))
  useEffect(() => {
    drafts.opened(draft)
    return () => drafts.closed(draft)
  }, [drafts, draft])
  return [draft, state]
}

/** What is written and not yet saved for a note that is only read here; null when nothing is. */
export function useUnsavedNote(id: NoteId | null, key: string): DraftState | null {
  const drafts = useNoteDrafts()
  return useSyncExternalStore(drafts.subscribe, () => drafts.find(id, key)?.state ?? null)
}
