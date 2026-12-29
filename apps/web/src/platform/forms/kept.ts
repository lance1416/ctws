/** What a form holds, compared by field: the one that was opened, as it is now, as it is elsewhere. */
export type FormField<V> = {
  /** As the form names it. */
  label: string
  /** What of the form it is: values that only mean something together are one field. */
  keys: readonly (keyof V)[]
  /** How its value reads; '' for none. */
  says: (values: V) => string
  /** The id of its control, or of what holds its controls. */
  at: string
}

/** How two values of a key compare, where their JSON would tell apart what is the same. */
type Same<V> = { [K in keyof V]?: (a: V[K], b: V[K]) => boolean }

export type FormSpec<V> = { fields: readonly FormField<V>[]; same?: Same<V> }

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The fields in which `a` and `b` differ. */
export const differing = <V>({ fields, same }: FormSpec<V>, a: V, b: V): FormField<V>[] =>
  fields.filter((f) => f.keys.some((k) => !(same?.[k] ?? sameJson)(a[k], b[k])))

const only = <V>(values: V, fields: readonly FormField<V>[]): Partial<V> =>
  Object.fromEntries(fields.flatMap((f) => f.keys.map((k) => [k, values[k]]))) as Partial<V>

/** A field's part of `values`. */
export const partOf = <V>(values: V, field: FormField<V>): Partial<V> => only(values, [field])

/**
 * A form put away and taken up again: what was changed in it over the thing as it is now. A
 * changed field keeps what it was changed from, so a change of it elsewhere since is still seen.
 */
export function rebase<V extends object>(
  spec: FormSpec<V>,
  kept: { values: V; opened: V },
  current: V,
): { values: V; opened: V } {
  const mine = differing(spec, kept.values, kept.opened)
  return {
    values: { ...current, ...only(kept.values, mine) },
    opened: { ...current, ...only(kept.opened, mine) },
  }
}

/**
 * The fields changed here that have been changed to something else elsewhere since the form was
 * opened. `seen` is what was shown of them already: saved again over that, they are meant.
 */
export function changedElsewhere<V>(
  spec: FormSpec<V>,
  { values, opened, now, seen }: { values: V; opened: V; now: V; seen: V | null },
): FormField<V>[] {
  const isIn = (fields: FormField<V>[]) => (f: FormField<V>) => fields.includes(f)
  return differing(spec, values, opened)
    .filter(isIn(differing(spec, now, opened)))
    .filter(isIn(differing(spec, now, values)))
    .filter((f) => seen === null || isIn(differing(spec, now, seen))(f))
}

/**
 * What an edit sends: the parts of `next` that are not as they were, so the rest is left alone.
 * Null when nothing is. Of `together`, parts that only mean something beside each other, all go
 * when one does.
 */
export function changesOf<B extends object>(
  next: B,
  was: B,
  together: readonly (readonly (keyof B)[])[] = [],
): Partial<B> | null {
  const keys = Object.keys(next) as (keyof B)[]
  const isChanged = (key: keyof B) => !sameJson(next[key], was[key])
  const sent = keys.filter(
    (key) => isChanged(key) || together.some((g) => g.includes(key) && g.some(isChanged)),
  )
  if (sent.length === 0) return null
  return Object.fromEntries(sent.map((key) => [key, next[key]])) as Partial<B>
}
