/**
 * At most `places` of a person's pieces of work at once, whichever of their requests each is for;
 * the others wait their turn, in the order they came.
 */
export function inTurns<Person>(places: number) {
  const lines = new Map<Person, { busy: number; waiting: (() => void)[] }>()

  return async <T>(person: Person, work: () => Promise<T>): Promise<T> => {
    const line = lines.get(person) ?? { busy: 0, waiting: [] }
    lines.set(person, line)
    // Who leaves hands the place on, so that nobody who comes between takes it.
    if (line.busy < places) line.busy += 1
    else await new Promise<void>((go) => line.waiting.push(go))
    try {
      return await work()
    } finally {
      const next = line.waiting.shift()
      if (next) next()
      else if ((line.busy -= 1) === 0) lines.delete(person)
    }
  }
}
