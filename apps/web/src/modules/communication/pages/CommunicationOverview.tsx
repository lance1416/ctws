import { useInfiniteQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { keyLabel } from '../../../platform/keyboard/keys'
import { monthTitle, ymd } from '../../../platform/time/dates'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { NewIcon } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { MORE_PATH } from '../../../shell/layout'
import {
  AreaPage,
  inGroups,
  ListGroup,
  ListTable,
  MoreRows,
  moreOf,
  noneWords,
  NoneFound,
  SortMenu,
} from '../../../shell/lists'
import { useRegistry } from '../../../shell/registry'
import { threadPagesQuery } from '../api'
import { FilterBar } from '../components/FilterBar'
import { FilterPhone } from '../components/FilterSheet'
import { threadCols, threadHeads, ThreadRows } from '../components/ThreadTable'
import { useFilters } from '../hooks/useFilters'
import { isFiltered, noneSentence, THREAD_SORTS } from '../logic/filters'

/** The communication overview: every thread, newest first, month by month. */
export function CommunicationOverview() {
  const { filters, names, text, narrowed, sort, sortBy, query, clear } = useFilters()
  const phone = usePhone()
  const zone = useTimeZone()
  const threads = useInfiniteQuery(threadPagesQuery(query))
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'communication')
  const log = () => creator && openNew(creator, { opens: true })

  const first = threads.data?.pages[0]
  const rows = threads.data?.pages.flatMap((p) => p.threads) ?? []
  const months = new Map(first?.months.map((m) => [m.month, m.count]))
  const groups =
    sort === 'followup'
      ? [{ head: undefined, rows }]
      : inGroups(rows, (t) => ymd(new Date(t.lastAt), zone).slice(0, 7))
  // One party chosen: every row would name them.
  const withCol = filters.with === undefined
  const Filters = phone ? FilterPhone : FilterBar
  return (
    <AreaPage
      title="Communication"
      total={first?.all}
      words={['thread', 'threads']}
      back={{ to: MORE_PATH, label: 'More' }}
      action={creator && { label: 'Log a message', keys: keyLabel('N X'), onPress: log }}
      search={{ label: 'Find a thread', ...text }}
      filters={<Filters awaiting={first?.counts.awaiting} />}
      sort={<SortMenu current={sort} choices={THREAD_SORTS} onPick={sortBy} />}
      narrowed={
        narrowed
          ? { shown: threads.isPlaceholderData ? undefined : first?.total, onClear: clear }
          : null
      }
    >
      <ListTable label="Threads" cols={threadCols(withCol)} heads={threadHeads(withCol)}>
        {isUnread(threads) ? (
          <BlockFailed what="threads" onRetry={() => void threads.refetch()} />
        ) : !first ? (
          <SkeletonRows />
        ) : first.all === 0 ? (
          <div className="flex flex-col items-start gap-3 px-4 py-4">
            <p className="text-ui text-ink">Nothing logged yet.</p>
            <button type="button" onClick={log} className={BUTTON.secondary}>
              <NewIcon size={16} aria-hidden="true" />
              Log a message
            </button>
          </div>
        ) : rows.length === 0 ? (
          <NoneFound onClear={clear}>
            {text.text
              ? noneWords('thread', text.text, isFiltered(filters))
              : noneSentence(filters, names)}
          </NoneFound>
        ) : (
          <>
            {groups.map(({ head, rows: of }) => (
              <ListGroup
                key={head ?? ''}
                head={head && monthTitle(head)}
                count={head === undefined ? undefined : months.get(head)}
              >
                <ThreadRows rows={of} withCol={withCol} />
              </ListGroup>
            ))}
            <MoreRows {...moreOf(threads, rows.length)} />
          </>
        )}
      </ListTable>
    </AreaPage>
  )
}
