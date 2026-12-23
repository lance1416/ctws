import { StateField, Transaction } from '@codemirror/state'

type Range = { from: number; to: number }

/**
 * Where the text put in by this editor's own hand is, in order: what Undo may take back. Text from
 * elsewhere is no part of it, whatever lies next to it.
 */
export const ownText = StateField.define<readonly Range[]>({
  create: () => [],
  update(own, tr) {
    if (!tr.docChanged) return own
    const found = own.map(({ from, to }) => ({
      from: tr.changes.mapPos(from, 1),
      to: tr.changes.mapPos(to, -1),
    }))
    if (tr.annotation(Transaction.addToHistory) !== false)
      tr.changes.iterChangedRanges((_fromA, _toA, from, to) => found.push({ from, to }))
    const out: Range[] = []
    for (const r of found.filter((f) => f.from < f.to).sort((a, b) => a.from - b.from)) {
      const last = out.at(-1)
      if (last && r.from <= last.to)
        out[out.length - 1] = { from: last.from, to: Math.max(last.to, r.to) }
      else out.push(r)
    }
    return out
  },
})

/** The characters of own text that a change at `from` to `to` takes away or goes in between. */
export function touched(own: readonly Range[], from: number, to: number): number {
  if (from === to) return own.some((r) => r.from < from && from < r.to) ? 1 : 0
  return own.reduce((n, r) => n + Math.max(0, Math.min(to, r.to) - Math.max(from, r.from)), 0)
}
