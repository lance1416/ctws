import type { ReadingItemResponse } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CloseIcon } from '../../../platform/ui/icons'
import { backWords } from '../../../shell/deletions'
import { useCloseInspector } from '../../../shell/inspector'
import { goesWith, goesWords } from '../../../shell/links'
import { ThingMenu } from '../../../shell/thing'
import { deleteReadingItem, readingQuery } from '../api'
import { useReadingTitle } from '../hooks/useReadingValues'
import { readingLabel } from '../logic/item'

/** The "…" of a reading item. */
export function ReadingMore({
  item,
  onDeleted,
  className,
}: {
  item: ReadingItemResponse
  onDeleted: () => void
  className?: string | undefined
}) {
  const qc = useQueryClient()
  const title = useReadingTitle(item)
  const label = readingLabel(item)
  return (
    <ThingMenu
      thing={{ type: 'reading', id: item.id, title: label }}
      className={className}
      own={
        item.kind === 'link' && item.title !== null
          ? [
              {
                label: item.fetchedTitle ? 'Use the page’s own title' : 'Remove the title',
                icon: CloseIcon,
                run: () => title.save(null),
              },
            ]
          : []
      }
      remove={{
        question: async () =>
          `Delete ${label}?${goesWords(await goesWith(qc, { type: 'reading', id: item.id }))} Notes about it, and the people, tasks and projects it is connected to, stay. ${backWords('reading')}`,
        run: () => deleteReadingItem(item.id),
        onDeleted,
      }}
    />
  )
}

/** The same in the inspector, whose head has it. */
export function ReadingPanelMore({
  id,
  className,
}: {
  id: string
  className?: string | undefined
}) {
  const close = useCloseInspector()
  const item = useQuery(readingQuery()).data?.find((i) => i.id === id)
  return item ? <ReadingMore item={item} onDeleted={close} className={className} /> : null
}
