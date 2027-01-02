import {
  focusManager,
  matchQuery,
  notifyManager,
  onlineManager,
  QueryCache,
  QueryClient,
  type Query,
  type QueryFunctionContext,
  type QueryKey,
  type QueryState,
  replaceEqualDeep,
} from '@tanstack/react-query'
import { TEAM_REFUSALS } from '@ctws/contracts'
import { ApiError, forThisAccount, isOtherAccount } from './api'
import { isGone } from './gone'
import { NoAnswerError } from './online'

/** How soon it is looked at again, when a turn has come and something is in its way. */
const SOON_MS = 1_000
/** The longest it waits between turns while the server does not answer, in turns. */
const MOST_TURNS = 6
/** A read with no answer by then is given up: on a connection that hangs there may never be one. */
const READ_MS = 15_000

export type Quietly = {
  /** Read by other ways only, whatever shows it. */
  never?: QueryKey
  /** The person is in the middle of something that a change of the page would disturb. */
  isBusy?: () => boolean
  /** The ids of what they are writing in: an answer that has lost one of them is not put in yet. */
  writtenIn?: () => readonly string[]
  /** Runs what changes the page, and keeps the person's place in it. */
  put?: (change: () => void) => void
}

type Answer = { query: Query; was: QueryState } & ({ data: unknown } | { error: unknown })

/** Whether it says that something with this id is not there any more, or not in this list. */
function hasLost(id: string, { was, ...answer }: Answer): boolean {
  const had = JSON.stringify(was.data).includes(id)
  if ('data' in answer) return had && !JSON.stringify(answer.data).includes(id)
  return isGone(answer.error) && (had || JSON.stringify(answer.query.queryKey).includes(id))
}

/** Whether only this read was refused; anything else would meet the page's other reads too. */
function isOfOneRead(error: unknown): boolean {
  if (!(error instanceof ApiError) || isOtherAccount(error)) return false
  const { status, type } = error
  return status < 500 && status !== 401 && status !== 429 && type !== TEAM_REFUSALS.notAMember
}

/**
 * Reads what is on the page again every `ms`, so that what somebody else changed shows by itself.
 * Nobody asked for it, so nothing tells of it: the reads are made beside the page's own, which are
 * neither called back nor seen to be on their way, and one that fails changes nothing. An answer is
 * put in only if nothing else has changed what it is of since it was asked for, and not while the
 * person is in the middle of something. One read goes first: while the server does not answer, it
 * is the only one, less and less often. Until what is returned is called.
 */
export function readAgainEvery(
  qc: QueryClient,
  ms: number,
  isOn: () => boolean,
  { never, isBusy = () => false, writtenIn = () => [], put = (change) => change() }: Quietly = {},
): () => void {
  let isStopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let isReading = false
  /** Turns in a row that the server did not answer, and the read that was tried last. */
  let misses = 0
  let missed: Query | null = null
  /** How long the page's own reads have been in the way. */
  let waited = 0
  /** Counts the writes: an answer from before one may be older than what the write shows. */
  let writes = 0

  const next = (after: number) => {
    clearTimeout(timer)
    if (!isStopped) timer = setTimeout(() => void look(), after)
  }
  const isShown = () => focusManager.isFocused() && onlineManager.isOnline()

  async function look(): Promise<void> {
    // Shown or online again, the page reads everything by itself.
    if (!isOn() || !isShown()) return next(ms)
    if (qc.isMutating() > 0 || isBusy()) return next(SOON_MS)
    // One that hangs does not keep the others from being read.
    if (qc.isFetching() > 0 && waited < ms) {
      waited += SOON_MS
      return next(SOON_MS)
    }
    waited = 0
    isReading = true
    try {
      misses = (await turn()) ? 0 : misses + 1
    } finally {
      isReading = false
    }
    next(ms * Math.min(2 ** Math.max(misses - 1, 0), MOST_TURNS))
  }

  /** False when the server did not answer. */
  async function turn(): Promise<boolean> {
    const before = writes
    // One with nothing to show says so itself, with its own way to try again.
    const queries = qc.getQueryCache().findAll({
      type: 'active',
      predicate: (q) =>
        q.state.data !== undefined &&
        q.state.fetchStatus === 'idle' &&
        !(never && matchQuery({ queryKey: never }, q)),
    })
    // The one that failed goes last, so that it cannot hold back the others for ever.
    const [first, ...rest] = queries.sort((a, b) => Number(a === missed) - Number(b === missed))
    if (!first) return true
    const beside = clientBeside(qc)
    const answers = [await readBeside(beside, first)]
    if ('error' in answers[0]! && !isOfOneRead(answers[0].error)) {
      missed = first
      return false
    }
    answers.push(...(await Promise.all(rest.map((q) => readBeside(beside, q)))))
    beside.clear()
    for (let held = 0; isBusy() || qc.isMutating() > 0; held += SOON_MS) {
      // Too old by then: the next turn reads it again.
      if (isStopped || held >= ms) return true
      await new Promise((r) => setTimeout(r, SOON_MS))
    }
    if (!isStopped && writes === before && isOn()) putIn(answers)
    return true
  }

  function putIn(answers: Answer[]): void {
    const written = writtenIn()
    const changes = answers.flatMap((answer) => {
      const { query, was } = answer
      // It would be taken away under their hands, and the next keys would go to the page.
      if (written.some((id) => hasLost(id, answer))) return []
      // Signed out meanwhile, nothing of that account may come back.
      if (query.state !== was || qc.getQueryCache().get(query.queryHash) !== query) return []
      if ('data' in answer) {
        const data = replaceEqualDeep(was.data, answer.data)
        if (data === was.data && was.status === 'success') return []
        return [() => void qc.setQueryData(query.queryKey, data)]
      }
      // Deleted elsewhere: read by the page itself, which then says so.
      if (!isGone(answer.error) || isGone(was.error)) return []
      const isIt = (q: Query) => q === query
      return [() => void qc.refetchQueries({ predicate: isIt }, { cancelRefetch: false })]
    })
    if (changes.length > 0)
      put(() => notifyManager.batch(() => changes.forEach((change) => change())))
  }

  /** The page has just read everything, or is about to: the next turn is a whole one away. */
  const startAgain = (isBack: boolean) => {
    if (!isBack) return
    misses = 0
    if (!isReading) next(ms)
  }
  const stops = [
    focusManager.subscribe(startAgain),
    onlineManager.subscribe(startAgain),
    qc.getMutationCache().subscribe((event) => {
      if (event.type === 'added') writes++
    }),
  ]
  next(ms)
  return () => {
    isStopped = true
    clearTimeout(timer)
    for (const stop of stops) stop()
  }
}

/** Another client, for one turn. A read that is refused is heard of as any other of the page. */
const clientBeside = (qc: QueryClient) =>
  new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => qc.getQueryCache().config.onError?.(error, query),
    }),
    defaultOptions: { queries: { gcTime: Infinity } },
  })

/** Reads what `query` reads, as many pages of it as the page has, without `query` being asked. */
async function readBeside(beside: QueryClient, query: Query): Promise<Answer> {
  const was = query.state
  const { queryKey, queryFn, ...options } = query.options
  if (typeof queryFn !== 'function') return { query, was, data: was.data }
  // A list in pages is read up to where it was.
  beside.setQueryData(query.queryKey, was.data)
  const over = new AbortController()
  const timer = setTimeout(() => over.abort(), READ_MS)
  const never = new Promise<never>((_, reject) =>
    over.signal.addEventListener('abort', () => reject(new NoAnswerError())),
  )
  try {
    const read = beside.fetchQuery({
      ...options,
      queryKey: query.queryKey,
      queryFn: (context: QueryFunctionContext) =>
        queryFn(Object.assign({}, context, { signal: forThisAccount(over.signal) })),
      staleTime: 0,
      gcTime: Infinity,
      retry: false,
      networkMode: 'always',
    })
    return { query, was, data: await Promise.race([read, never]) }
  } catch (error) {
    return { query, was, error }
  } finally {
    clearTimeout(timer)
  }
}
