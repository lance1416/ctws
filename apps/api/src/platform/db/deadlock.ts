import { causeChain } from './sql'

/** Postgres ended this transaction to let another go on that waited for it (SQLSTATE 40P01). */
const isDeadlock = (error: unknown): boolean => causeChain(error).some((e) => e.code === '40P01')

const TRIES = 3

/**
 * Runs a whole transaction again that Postgres ended over a deadlock: nothing of it was written,
 * and the one it was in the way of has gone on. For one that locks many rows, in an order that
 * others cannot keep to.
 */
export async function againOnDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let tried = 1; ; tried += 1) {
    try {
      return await run()
    } catch (error) {
      if (tried === TRIES || !isDeadlock(error)) throw error
    }
  }
}
