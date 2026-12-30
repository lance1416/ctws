import { focusManager, QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readAgainOnReturn } from './returned'

let qc: QueryClient
beforeEach(() => {
  focusManager.setFocused(true)
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  readAgainOnReturn(qc)
  qc.mount()
})
afterEach(() => {
  qc.unmount()
  qc.clear()
  focusManager.setFocused(undefined)
})

const goAndReturn = () => {
  focusManager.setFocused(false)
  focusManager.setFocused(true)
}
const settle = () => new Promise((r) => setTimeout(r, 20))

/** A page with one read, each answered by hand. */
function page() {
  const reads: { answer: (says: string) => void; fail: () => void; signal: AbortSignal }[] = []
  const observer = new QueryObserver(qc, {
    queryKey: ['list'],
    queryFn: ({ signal }) =>
      new Promise<string>((answer, reject) =>
        reads.push({ answer, fail: () => reject(new Error('no')), signal }),
      ),
  })
  const stop = observer.subscribe(() => {})
  return { reads, stop, shown: () => observer.getCurrentResult().data }
}

it('reads once more what was on its way, when it has been answered', async () => {
  const { reads, stop, shown } = page()
  goAndReturn()
  await settle()
  expect(reads).toHaveLength(1)
  reads[0]!.answer('old')
  await settle()
  expect(shown()).toBe('old')
  expect(reads).toHaveLength(2)
  reads[1]!.answer('new')
  await settle()
  expect(shown()).toBe('new')
  expect(reads).toHaveLength(2)
  stop()
})

it('calls no read back, and owes one more for many returns', async () => {
  const { reads, stop, shown } = page()
  for (let i = 0; i < 20; i++) goAndReturn()
  await settle()
  expect(reads).toHaveLength(1)
  expect(reads[0]!.signal.aborted).toBe(false)
  reads[0]!.answer('old')
  await settle()
  for (let i = 0; i < 20; i++) goAndReturn()
  reads[1]!.answer('newer')
  await settle()
  expect(shown()).toBe('newer')
  reads[2]!.answer('newest')
  await settle()
  expect(shown()).toBe('newest')
  expect(reads).toHaveLength(3)
  stop()
})

it('leaves every other read as it was', async () => {
  const { reads, stop } = page()
  reads[0]!.answer('one')
  await settle()
  expect(reads).toHaveLength(1)
  // Nothing on its way: the return itself reads it, once.
  goAndReturn()
  await settle()
  reads[1]!.answer('two')
  await settle()
  void qc.invalidateQueries()
  await settle()
  reads[2]!.answer('three')
  await settle()
  expect(reads).toHaveLength(3)
  stop()
})

it('reads one that failed once more, and one no longer shown not at all', async () => {
  const { reads, stop, shown } = page()
  goAndReturn()
  reads[0]!.fail()
  await settle()
  expect(reads).toHaveLength(2)
  goAndReturn()
  stop()
  reads[1]!.answer('late')
  await settle()
  expect(reads).toHaveLength(2)
  expect(shown()).not.toBe('late')
})
