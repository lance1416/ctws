import { expect, it } from 'vitest'
import { inTurns } from './turns'

/** A piece of work that ends when it is told to. */
function pieces() {
  const begun: string[] = []
  const ends = new Map<string, () => void>()
  const work = (name: string) => () => {
    begun.push(name)
    return new Promise<void>((resolve) => ends.set(name, resolve))
  }
  const settled = () => new Promise((go) => setImmediate(go))
  return {
    begun,
    work,
    end: async (name: string) => {
      ends.get(name)!()
      await settled()
    },
  }
}

it('lets so many of one person begin, the rest in their order, and others at once', async () => {
  const inTurn = inTurns<string>(2)
  const { begun, work, end } = pieces()
  for (const name of ['a', 'b', 'c', 'd']) void inTurn('Ada', work(name))
  void inTurn('Bo', work('of Bo'))
  expect(begun).toEqual(['a', 'b', 'of Bo'])
  await end('b')
  expect(begun).toEqual(['a', 'b', 'of Bo', 'c'])
  void inTurn('Ada', work('e'))
  await end('a')
  await end('c')
  expect(begun.slice(4)).toEqual(['d', 'e'])
})

it('hands the place on when a piece fails', async () => {
  const inTurn = inTurns<string>(1)
  const failing = inTurn('Ada', () => Promise.reject(new Error('gone')))
  const next = inTurn('Ada', () => Promise.resolve('done'))
  await expect(failing).rejects.toThrow('gone')
  expect(await next).toBe('done')
})
