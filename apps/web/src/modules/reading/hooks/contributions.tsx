import { idFrom, readingId } from '@ctws/contracts'
import { isUnread } from '../../../platform/http/gone'
import { isReadingUrl } from '../logic/readingUrl'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { CaptureTargetState } from '../../../shell/contract'
import { useRefresh } from '../../../shell/registry'
import { createReadingItem, patchReadingItem, readingCalendarQuery, readingKeys } from '../api'
import { READING_ID } from '../logic/id'

/** A pasted url lands here instead of the inbox; nothing is fetched, so it is always there. */
export function useReadingCapture(): CaptureTargetState {
  const refresh = useRefresh()
  return {
    target: {
      name: 'To read',
      to: `/${READING_ID}`,
      submit: async (line, { projectId, date }, make) => {
        // A link is a link; anything else typed with Reading chosen is a book's title.
        const text = line.trim()
        const link = isReadingUrl(text)
        const where = { projectId, planOn: date }
        // Its kind is settled once made: a title after a link is another thing.
        const made = await make(
          link ? 'link' : 'book',
          (id) =>
            createReadingItem({
              id: idFrom(readingId, id),
              ...(link ? { kind: 'link', url: text } : { kind: 'book', title: text }),
            }),
          (there) =>
            patchReadingItem(there.id, { ...(link ? { url: text } : { title: text }), ...where }),
        )
        if (made.projectId !== projectId || made.planOn !== date)
          await patchReadingItem(made.id, where)
        // Not awaited: the capture box is free for the next line once the server has this one.
        void refresh(['reading'], [readingKeys.all])
        return `/${READING_ID}/${made.id}`
      },
    },
  }
}

/** Finish-by days, already in the account's zone. */
export function useReadingEntries(range: { from: string; to: string }) {
  // The month stepped away from stays drawn until the next one is in.
  const result = useQuery({ ...readingCalendarQuery(range), placeholderData: keepPreviousData })
  return {
    entries: result.data ?? [],
    isError: isUnread(result),
    isPending: result.isPending || result.isPlaceholderData,
    retry: () => void result.refetch(),
  }
}
