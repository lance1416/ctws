import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { inColumns } from '../../../../platform/ui/columns'
import type { Registry } from '../../../../shell/registry'
import { SaysEmpty } from '../../../../shell/rows'

export type Beside = Registry['todayBlocks'][number]
export const keyOf = (b: Beside) => `${b.moduleId}:${b.id}`

/** Which of the modules' blocks have said they have nothing, by key. */
export function useEmpties() {
  const [empties, setEmpties] = useState<ReadonlySet<string>>(new Set())
  const says = useCallback((key: string, empty: boolean) => {
    setEmpties((was) => {
      if (was.has(key) === empty) return was
      const now = new Set(was)
      if (empty) now.add(key)
      else now.delete(key)
      return now
    })
  }, [])
  return { empties, says }
}

/**
 * Every block's column, those with nothing under the one before. Shared out as the
 * side is first shown (`shown`) and when the width changes, not as a block empties: a block that
 * changed column would start afresh, and read its list again before the change that emptied it is
 * saved.
 */
export function useSideColumns(
  blocks: readonly Beside[],
  empties: ReadonlySet<string>,
  side: number,
  shown: boolean,
): Beside[][] {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (shown) setSettled(true)
  }, [shown])
  const [kept, keep] = useState<{ side: number; columns: Beside[][] } | null>(null)
  if (kept?.side === side) return kept.columns
  const columns = shareOut(blocks, (b) => empties.has(keyOf(b)), side)
  if (settled) keep({ side, columns })
  return columns
}

/** `blocks` in order across up to `side` columns, counting only those that have something. */
export function shareOut<T>(
  blocks: readonly T[],
  isEmpty: (block: T) => boolean,
  side: number,
): T[][] {
  const filled = inColumns(
    blocks.filter((b) => !isEmpty(b)),
    side,
  )
  if (filled.length < 2) return [[...blocks]]
  const out: T[][] = filled.map(() => [])
  let at = 0
  for (const b of blocks) {
    if (!isEmpty(b)) at = filled.findIndex((column) => column.includes(b))
    out[at]!.push(b)
  }
  return out
}

/** Tells one block apart from the others when it says it has nothing. */
export function Telling({
  of,
  says,
  children,
}: {
  of: string
  says: (key: string, empty: boolean) => void
  children: ReactNode
}) {
  const say = useCallback((empty: boolean) => says(of, empty), [says, of])
  return <SaysEmpty value={say}>{children}</SaysEmpty>
}

const OR = new Intl.ListFormat('en-GB', { type: 'disjunction' })

/** The blocks with nothing, by name, in one line under the ones with something. */
export function NothingIn({ blocks }: { blocks: readonly Beside[] }) {
  if (blocks.length === 0) return null
  return (
    // A block's last row done, the focus comes here from it (`focusAfter`).
    <p
      data-nothing-today
      tabIndex={-1}
      className="px-3.5 py-2 text-ui text-muted focus:outline-none max-lg:px-1"
    >
      Nothing in {OR.format(blocks.map((b) => b.title))}.
    </p>
  )
}
