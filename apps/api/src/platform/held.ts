/**
 * Values this process keeps for a while, by account: each dropped `ms` after it was last put, or
 * sooner for room. `each` is one account's room, so that none takes another's, and `all` the room
 * of all together, both counted by what `weigh` says of a value.
 */
export function held<V>(
  clock: () => Date,
  { ms, each, all }: { ms: number; each: number; all: number },
  weigh: (value: V) => number = () => 1,
) {
  type Own = { weight: number; values: Map<string, { value: V; at: number }> }
  /** Each account's values, oldest put first; an account with none is not held. */
  const accounts = new Map<string, Own>()
  let weight = 0

  const drop = (account: string, key: string) => {
    const own = accounts.get(account)
    const entry = own?.values.get(key)
    if (!own || !entry) return
    own.values.delete(key)
    own.weight -= weigh(entry.value)
    weight -= weigh(entry.value)
    if (own.values.size === 0) accounts.delete(account)
  }
  const oldest = (own: Own) => own.values.keys().next().value!
  const expire = () => {
    const before = clock().getTime() - ms
    for (const [account, own] of accounts)
      for (const [key, { at }] of own.values) {
        if (at >= before) break
        drop(account, key)
      }
  }

  return {
    get(account: string, key: string): V | undefined {
      expire()
      return accounts.get(account)?.values.get(key)?.value
    },
    put(account: string, key: string, value: V): void {
      expire()
      drop(account, key)
      const own: Own = accounts.get(account) ?? { weight: 0, values: new Map() }
      accounts.set(account, own)
      own.values.set(key, { value, at: clock().getTime() })
      own.weight += weigh(value)
      weight += weigh(value)
      while (own.weight > each) drop(account, oldest(own))
      while (weight > all) {
        const [name, largest] = [...accounts].reduce((a, b) => (b[1].weight > a[1].weight ? b : a))
        drop(name, oldest(largest))
      }
    },
    drop,
  }
}
