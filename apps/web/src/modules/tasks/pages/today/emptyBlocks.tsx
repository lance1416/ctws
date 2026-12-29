import { useCallback, useState, type ReactNode } from 'react'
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
