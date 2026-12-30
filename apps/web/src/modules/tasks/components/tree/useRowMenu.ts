import type { TaskId } from '@ctws/contracts'
import { useRef, useState } from 'react'

/**
 * Which row's "…" is open: pressed itself, or asked for by a right click or a key on its row. Asked
 * for by the key, the focus goes back to the row, where the next key is answered.
 */
export function useRowMenu(handles: { get: (id: TaskId) => HTMLElement | null }) {
  const [openOf, setOpenOf] = useState<TaskId | null>(null)
  const byKey = useRef(false)
  const open = (id: TaskId) => {
    byKey.current = false
    setOpenOf(id)
  }
  return {
    open,
    openByKey: (id: TaskId) => {
      open(id)
      byKey.current = true
    },
    held: (id: TaskId) => ({
      open: openOf === id,
      onOpenChange: (next: boolean) => {
        if (next) return open(id)
        setOpenOf(null)
        if (!byKey.current) return
        byKey.current = false
        // Once the menu has gone and given the focus to its button.
        setTimeout(() => {
          const row = handles.get(id)
          if (row?.closest('li')?.contains(document.activeElement)) row.focus()
        })
      },
    }),
  }
}
