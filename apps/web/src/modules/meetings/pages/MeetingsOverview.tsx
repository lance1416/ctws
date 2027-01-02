import type { MeetingListRow } from '@ctws/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { space } from '../../../platform/http/space'
import { monthTitle } from '../../../platform/time/dates'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { KIND_ICON } from '../../../platform/ui/icons'
import { useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { MORE_PATH, ModuleEmpty } from '../../../shell/layout'
import {
  AreaPage,
  countWords,
  FilterChip,
  inGroups,
  ListGroup,
  ListTable,
  MoreRows,
  moreOf,
  noneWords,
  NoneFound,
  useAddress,
  useListText,
} from '../../../shell/lists'
import { ProjectFilter } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { meetingPagesQuery } from '../api'
import {
  MEETING_COLS,
  MEETING_COLS_TO_WRITE,
  MEETING_HEADS,
  MEETING_HEADS_TO_WRITE,
  MeetingRows,
} from '../components/MeetingRows'
import { WithFilter } from '../components/WithFilter'
import { dayOf } from '../logic/dayOf'
import { isFiltered, listedOf, listQuery } from '../logic/listed'

const PARTS = [
  { part: 'coming', title: 'Coming' },
  { part: 'past', title: 'Past' },
] as const

/**
 * The meetings overview: every one there is, a repeating one once at its next day, or its last
 * when it is over. What is coming, the nearest first, then what is past, the latest first.
 */
export function MeetingsOverview() {
  const [params, change] = useAddress()
  const text = useListText()
  const listed = listedOf(params)
  const zone = useTimeZone()
  const meetings = useInfiniteQuery(meetingPagesQuery(listQuery(listed, text.text)))
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'meeting')

  const first = meetings.data?.pages[0]
  if (first?.all === 0) return <ModuleEmpty kind="meeting" />

  const clear = () => change({ q: null, notes: null, project: null, with: null })
  const filtered = isFiltered(listed)
  const rows = meetings.data?.pages.flatMap((p) => p.meetings) ?? []
  const more = moreOf(meetings, rows.length)
  const countOf = (part: MeetingListRow['part'], month: string) =>
    first?.months.find((m) => m.part === part && m.month === month)?.count
  const shown = meetings.isPlaceholderData ? undefined : first?.total
  return (
    <AreaPage
      title="Meetings"
      total={first?.all}
      words={['meeting', 'meetings']}
      back={{ to: MORE_PATH, label: 'More' }}
      action={creator && { label: 'New meeting', onPress: () => openNew(creator, { opens: true }) }}
      search={{ label: 'Find a meeting', ...text }}
      filters={
        <>
          <FilterChip
            icon={KIND_ICON.note}
            count={first?.counts.noNotes}
            on={listed.noNotes}
            onToggle={() => change({ notes: listed.noNotes ? null : 'none' })}
          >
            No notes yet
          </FilterChip>
          <ProjectFilter current={listed.project} onPick={(project) => change({ project })} />
          {!space.team && (
            <WithFilter current={listed.with} onPick={(id) => change({ with: id })} />
          )}
        </>
      }
      narrowed={
        filtered || text.text !== ''
          ? {
              shown,
              ...(listed.noNotes && shown !== undefined
                ? { says: `${countWords(shown, 'meeting', 'meetings')} held without notes` }
                : {}),
              onClear: clear,
            }
          : null
      }
    >
      {rows.length === 0 ? (
        <ListTable label="Meetings">
          {isUnread(meetings) ? (
            <BlockFailed what="meetings" onRetry={() => void meetings.refetch()} />
          ) : meetings.isPending ? (
            <SkeletonRows />
          ) : (
            <NoneFound onClear={clear}>{noneWords('meeting', text.text, filtered)}</NoneFound>
          )}
        </ListTable>
      ) : (
        PARTS.map(({ part, title }) => {
          const of = rows.filter((m) => m.part === part)
          if (of.length === 0) return null
          return (
            <div key={part} className="flex flex-col gap-2">
              <h2 className="flex items-baseline gap-2 text-subject text-ink">
                {title}
                <span data-count className="text-ui font-normal text-muted tabular-nums">
                  {first?.[part].toLocaleString('en-US')}
                </span>
              </h2>
              <ListTable
                label={title}
                cols={listed.noNotes ? MEETING_COLS_TO_WRITE : MEETING_COLS}
                heads={listed.noNotes ? MEETING_HEADS_TO_WRITE : MEETING_HEADS}
                rows={inGroups(of, (m) => dayOf(m, zone).slice(0, 7)).map((g) => (
                  <ListGroup key={g.head} head={monthTitle(g.head)} count={countOf(part, g.head)}>
                    <MeetingRows rows={g.rows} toWrite={listed.noNotes} />
                  </ListGroup>
                ))}
              >
                {part === rows.at(-1)?.part && <MoreRows {...more} />}
              </ListTable>
            </div>
          )
        })
      )}
    </AreaPage>
  )
}
