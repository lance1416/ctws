import {
  focusManager,
  InfiniteQueryObserver,
  MutationObserver,
  onlineManager,
  QueryCache,
  QueryClient,
  QueryObserver,
} from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { NoAnswerError } from './online'
import { retryOnce } from './retry'
import { type Quietly, readAgainEvery } from './everySoOften'

const MS = 20_000
const heard = vi.fn()
let qc: QueryClient
let stops: (() => void)[]
let isOn: boolean

beforeEach(() => {
  vi.useFakeTimers()
  focusManager.setFocused(true)
  heard.mockReset()
  isOn = true
  stops = []
  qc = new QueryClient({
    defaultOptions: { queries: { retry: retryOnce } },
    queryCache: new QueryCache({ onError: heard }),
  })
  qc.mount()
})
afterEach(() => {
  for (const stop of stops) stop()
  qc.unmount()
  qc.clear()
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

const start = (how?: Quietly) => stops.push(readAgainEvery(qc, MS, () => isOn, how))
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/** A read on the page, its answers given by `says`, which is told how many; what it drew. */
function shown(key: string, says: (n: number) => unknown) {
  let n = 0
  const read = vi.fn(async () => says(++n))
  const draws: unknown[] = []
  const observer = new QueryObserver(qc, { queryKey: [key], queryFn: read })
  const result = observer.trackResult(observer.getCurrentResult())
  void [result.data, result.isError, result.isFetching]
  stops.push(observer.subscribe((r) => draws.push([r.data, r.isError, r.isFetching])))
  return { read, draws, now: () => observer.getCurrentResult() }
}

it('reads what is on the page once in each turn, and shows what changed', async () => {
  let title = 'Old'
  const list = shown('list', () => [{ title }])
  start()
  await pass(100)
  expect(list.read).toHaveBeenCalledTimes(1)
  title = 'New'
  await pass(MS - 200)
  expect(list.read).toHaveBeenCalledTimes(1)
  await pass(200)
  expect(list.read).toHaveBeenCalledTimes(2)
  expect(list.now().data).toEqual([{ title: 'New' }])
  await pass(MS)
  expect(list.read).toHaveBeenCalledTimes(3)
})

it('draws nothing for the same answer, and is not seen to be reading', async () => {
  const list = shown('list', () => [{ title: 'Same' }])
  start()
  await pass(100)
  list.draws.length = 0
  await pass(3 * MS)
  expect(list.read).toHaveBeenCalledTimes(4)
  expect(list.draws).toEqual([])
})

it('asks for nothing while it is off, and begins when it is on', async () => {
  isOn = false
  const list = shown('list', () => 1)
  start()
  await pass(10 * MS)
  expect(list.read).toHaveBeenCalledTimes(1)
  isOn = true
  await pass(MS)
  expect(list.read).toHaveBeenCalledTimes(2)
})

it('asks for nothing once it was stopped, nor puts in what was on its way', async () => {
  let answer: ((v: number) => void) | undefined
  const list = shown('list', (n) => (n === 1 ? 1 : new Promise((r) => (answer = r))))
  start()
  await pass(MS)
  stops.pop()!()
  answer!(2)
  await pass(10 * MS)
  expect(list.read).toHaveBeenCalledTimes(2)
  expect(list.now().data).toBe(1)
})

it('asks for nothing while hidden or offline; the next turn is a whole one after the return', async () => {
  const list = shown('list', () => 1)
  start()
  await pass(100)
  focusManager.setFocused(false)
  await pass(10 * MS)
  expect(list.read).toHaveBeenCalledTimes(1)
  focusManager.setFocused(true)
  await pass(MS - 1000)
  // The return itself read it.
  expect(list.read).toHaveBeenCalledTimes(2)
  await pass(1000)
  expect(list.read).toHaveBeenCalledTimes(3)
  onlineManager.setOnline(false)
  await pass(10 * MS)
  expect(list.read).toHaveBeenCalledTimes(3)
})

it('waits for a write, and reads soon after it', async () => {
  const list = shown('list', () => 1)
  start()
  await pass(100)
  let land: (() => void) | undefined
  const write = new MutationObserver(qc, { mutationFn: () => new Promise<void>((r) => (land = r)) })
  void write.mutate()
  await pass(3 * MS)
  expect(list.read).toHaveBeenCalledTimes(1)
  land!()
  await pass(1000)
  expect(list.read).toHaveBeenCalledTimes(2)
})

it('waits for a read of the page, and does not call it back', async () => {
  let answer: ((v: number) => void) | undefined
  const list = shown('list', () => new Promise((r) => (answer = r)))
  start()
  await pass(3 * MS)
  expect(list.read).toHaveBeenCalledTimes(1)
  answer!(7)
  await pass(1)
  expect(list.now().data).toBe(7)
})

it('drops an answer from before a write, and one of something put in meanwhile', async () => {
  const answers: ((v: string) => void)[] = []
  const list = shown('list', () => new Promise((r) => answers.push(r)))
  start()
  answers[0]!('old')
  await pass(MS)
  expect(answers).toHaveLength(2)
  const write = new MutationObserver(qc, { mutationFn: async () => {} })
  await write.mutate()
  answers[1]!('before the write')
  await pass(1)
  expect(list.now().data).toBe('old')
  await pass(MS)
  expect(answers).toHaveLength(3)
  qc.setQueryData(['list'], 'mine')
  answers[2]!('before mine')
  await pass(1)
  expect(list.now().data).toBe('mine')
})

it('waits while the person is busy, both to ask and to put in', async () => {
  let busy = true
  let n = 1
  const answers: ((v: number) => void)[] = []
  const list = shown('list', () => (n++ === 1 ? 1 : new Promise((r) => answers.push(r as never))))
  const put = vi.fn((change: () => void) => change())
  start({ isBusy: () => busy, put })
  await pass(2 * MS)
  expect(list.read).toHaveBeenCalledTimes(1)
  busy = false
  await pass(1000)
  expect(list.read).toHaveBeenCalledTimes(2)
  busy = true
  answers[0]!(2)
  await pass(5000)
  expect(list.now().data).toBe(1)
  expect(put).not.toHaveBeenCalled()
  busy = false
  await pass(1000)
  expect(list.now().data).toBe(2)
  expect(put).toHaveBeenCalledTimes(1)
})

it('does not take away what the person writes in, until they have stopped; the rest shows', async () => {
  let writes = true
  const list = shown('list', (n) => (n === 1 ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'b', n }]))
  const other = shown('other', (n) => n)
  const one = shown('a', (n) => {
    if (n > 1) throw new ApiError(404, 'Not found')
    return { id: 'a' }
  })
  start({ writtenIn: () => (writes ? ['a'] : []) })
  await pass(2 * MS + 100)
  expect(list.read).toHaveBeenCalledTimes(3)
  expect(list.now().data).toHaveLength(2)
  expect(one.now().error).toBeNull()
  expect(other.now().data).toBe(3)
  writes = false
  await pass(MS)
  expect(list.now().data).toHaveLength(1)
  expect(one.now().error).toMatchObject({ status: 404 })
})

it('gives up a read that is never answered, and goes on', async () => {
  const given: AbortSignal[] = []
  let hangs = false
  const read = vi.fn(({ signal }: { signal: AbortSignal }) => {
    given.push(signal)
    return hangs ? new Promise<number>(() => {}) : Promise.resolve(given.length)
  })
  const observer = new QueryObserver(qc, { queryKey: ['hung'], queryFn: read })
  stops.push(observer.subscribe(() => {}))
  start()
  await pass(100)
  hangs = true
  await pass(MS)
  expect(read).toHaveBeenCalledTimes(2)
  await pass(MS)
  expect(given[1]!.aborted).toBe(true)
  hangs = false
  await pass(2 * MS)
  expect(observer.getCurrentResult().data).toBeGreaterThan(2)
})

it('is not held for ever by a read of the page that is never answered', async () => {
  const list = shown('list', (n) => n)
  start()
  await pass(100)
  shown('hung', () => new Promise(() => {}))
  await pass(2 * MS + 2000)
  expect(list.now().data).toBe(2)
})

it('brings back nothing that was taken off the page since, as at a sign-out', async () => {
  const list = shown('list', (n) => {
    if (n > 1) qc.clear()
    return n
  })
  start()
  await pass(MS + 100)
  expect(list.read).toHaveBeenCalledTimes(2)
  expect(qc.getQueryData(['list'])).toBeUndefined()
})

it('lets go of an answer that was held for a whole turn', async () => {
  let busy = false
  let n = 1
  const list = shown('list', () => ((busy = n > 1), n++))
  start({ isBusy: () => busy })
  await pass(2 * MS + 1000)
  expect(list.read).toHaveBeenCalledTimes(2)
  expect(list.now().data).toBe(1)
  busy = false
  await pass(MS)
  expect(list.read).toHaveBeenCalledTimes(3)
})

it('says nothing of a read that failed, and keeps what is there', async () => {
  let fails = false
  const list = shown('list', () => {
    if (fails) throw new ApiError(500, 'no')
    return 'there'
  })
  start()
  await pass(100)
  list.draws.length = 0
  fails = true
  await pass(MS)
  expect(list.read).toHaveBeenCalledTimes(2)
  expect(list.draws).toEqual([])
  expect(list.now()).toMatchObject({ data: 'there', isError: false })
})

it('asks one thing only, less and less often, while the server does not answer', async () => {
  let away = false
  const says = () => {
    if (away) throw new NoAnswerError()
    return 1
  }
  const lists = ['a', 'b', 'c'].map((key) => shown(key, says))
  const reads = () => lists.reduce((n, l) => n + l.read.mock.calls.length, 0)
  start()
  await pass(100)
  expect(reads()).toBe(3)
  away = true
  const at: number[] = []
  for (let turn = 1; turn <= 30; turn++) {
    const before = reads()
    await pass(MS)
    if (reads() > before) at.push(turn)
    expect(reads() - before).toBeLessThanOrEqual(1)
  }
  expect(at).toEqual([1, 2, 4, 8, 14, 20, 26])
  // Back again: all of it, and in each turn from then on.
  away = false
  await pass(2 * MS)
  const before = reads()
  await pass(MS)
  expect(reads() - before).toBe(3)
})

it('reads the others though one of them always fails', async () => {
  shown('a', (n) => {
    if (n > 1) throw new ApiError(500, 'no')
    return 1
  })
  const good = shown('b', () => 1)
  start()
  await pass(100)
  await pass(MS)
  expect(good.read).toHaveBeenCalledTimes(1)
  await pass(2 * MS)
  expect(good.read).toHaveBeenCalledTimes(3)
})

it('tells the page of a thing that is gone, once', async () => {
  const one = shown('one', (n) => {
    if (n > 1) throw new ApiError(404, 'Not found')
    return 1
  })
  start()
  await pass(MS + 10)
  expect(one.now().error).toMatchObject({ status: 404 })
  expect(one.read).toHaveBeenCalledTimes(3)
  one.draws.length = 0
  await pass(MS)
  expect(one.read).toHaveBeenCalledTimes(4)
  expect(one.draws).toEqual([])
})

it('lets the page hear why it was refused', async () => {
  const list = shown('list', (n) => {
    if (n > 1) throw new ApiError(401, 'no')
    return 1
  })
  start()
  await pass(MS)
  expect(heard).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }), expect.anything())
  expect(list.now().isError).toBe(false)
})

it('never reads what it is told not to, nor what shows nothing', async () => {
  const me = shown('me', () => 1)
  const failed = shown('failed', () => {
    throw new ApiError(400, 'no')
  })
  start({ never: ['me'] })
  await pass(5 * MS)
  expect(me.read).toHaveBeenCalledTimes(1)
  const failures = failed.read.mock.calls.length
  await pass(5 * MS)
  expect(failed.read).toHaveBeenCalledTimes(failures)
})

it('reads a list in pages as far as it was opened', async () => {
  const from = vi.fn(async ({ pageParam }: { pageParam: number }) => [`${pageParam}`])
  const observer = new InfiniteQueryObserver(qc, {
    queryKey: ['pages'],
    queryFn: from,
    initialPageParam: 0,
    getNextPageParam: (_last, all) => (all.length < 5 ? all.length : null),
  })
  stops.push(observer.subscribe(() => {}))
  start()
  await pass(100)
  await observer.fetchNextPage()
  from.mockImplementation(async ({ pageParam }) => [`new ${pageParam}`])
  await pass(MS)
  expect(from).toHaveBeenCalledTimes(4)
  const { data, hasNextPage } = observer.getCurrentResult()
  expect(data?.pages).toEqual([['new 0'], ['new 1']])
  expect(hasNextPage).toBe(true)
})
