import { idFrom, personId } from '@ctws/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { ByStatusIcon, KIND_ICON, LinkIcon } from '../../../platform/ui/icons'
import { openCapture } from '../../../shell/capture'
import { MORE_PATH, ModuleEmpty } from '../../../shell/layout'
import {
  AreaPage,
  FilterChoices,
  FilterPop,
  ListGroup,
  ListTable,
  MoreRows,
  moreOf,
  noneWords,
  NoneFound,
  SortMenu,
  useAddress,
  useListText,
} from '../../../shell/lists'
import { ProjectFilter } from '../../../shell/projects'
import { readingPagesQuery } from '../api'
import { AddReading } from '../components/AddReading'
import { READING_COLS, READING_HEADS, ReadingRows } from '../components/ReadingRows'
import { READING_STATUS_LABEL } from '../logic/item'
import {
  isFiltered,
  listedOf,
  listQuery,
  READING_KIND_NAME,
  READING_PARTS,
  READING_SORTS,
} from '../logic/listed'

/**
 * The reading overview: every item, by what is being read, waits, is finished and was dropped.
 * Added from a person's page, the line to add with says it is what they recommended.
 */
export function ReadingOverview() {
  const [params, change] = useAddress()
  const text = useListText()
  const listed = listedOf(params)
  const items = useInfiniteQuery(readingPagesQuery(listQuery(listed, text.text)))
  const recommender = params.get('recommendedBy')
  const by = recommender
    ? { id: idFrom(personId, recommender), name: params.get('by') ?? 'them' }
    : null

  const add = () => openCapture('reading')
  const first = items.data?.pages[0]
  if (first?.all === 0 && !by) return <ModuleEmpty kind="reading" onNew={add} says="Add reading" />

  const clear = () => change({ q: null, status: null, kind: null, project: null })
  const filtered = isFiltered(listed)
  const rows = items.data?.pages.flatMap((p) => p.reading) ?? []
  const counts = first?.counts
  return (
    <AreaPage
      title="Reading"
      total={first?.all}
      words={['item', 'items']}
      back={{ to: MORE_PATH, label: 'More' }}
      action={{ label: 'Add reading', onPress: add }}
      search={{ label: 'Find something to read', ...text }}
      filters={
        <>
          <FilterPop
            icon={ByStatusIcon}
            name="State"
            value={listed.status && READING_STATUS_LABEL[listed.status]}
            onRemove={() => change({ status: null })}
          >
            {(close) => (
              <FilterChoices
                current={listed.status}
                choices={READING_PARTS.map((s) => ({
                  value: s,
                  label: READING_STATUS_LABEL[s],
                  ...(counts && { count: counts[s] }),
                }))}
                onPick={(status) => {
                  change({ status })
                  close()
                }}
              />
            )}
          </FilterPop>
          <FilterPop
            icon={KIND_ICON.reading}
            name="Book or link"
            value={listed.kind && READING_KIND_NAME[listed.kind]}
            onRemove={() => change({ kind: null })}
          >
            {(close) => (
              <FilterChoices
                current={listed.kind}
                choices={(['book', 'link'] as const).map((k) => ({
                  value: k,
                  label: READING_KIND_NAME[k],
                  icon: k === 'book' ? KIND_ICON.reading : LinkIcon,
                  ...(counts && { count: counts[k] }),
                }))}
                onPick={(kind) => {
                  change({ kind })
                  close()
                }}
              />
            )}
          </FilterPop>
          <ProjectFilter current={listed.project} onPick={(project) => change({ project })} />
        </>
      }
      sort={
        <SortMenu
          current={listed.sort}
          choices={READING_SORTS}
          onPick={(id) => change({ sort: id === 'added' ? null : id })}
        />
      }
      narrowed={
        filtered || text.text !== ''
          ? { shown: items.isPlaceholderData ? undefined : first?.total, onClear: clear }
          : null
      }
    >
      {by && (
        <div className="max-w-[52ch]">
          <AddReading recommendedBy={by} />
        </div>
      )}
      {first?.all !== 0 && (
        <ListTable
          label="Reading"
          cols={READING_COLS}
          heads={READING_HEADS}
          rows={
            !isUnread(items) &&
            rows.length > 0 &&
            READING_PARTS.map((status) => {
              const of = rows.filter((i) => i.status === status)
              return (
                of.length > 0 && (
                  <ListGroup
                    key={status}
                    head={READING_STATUS_LABEL[status]}
                    count={first?.groups[status]}
                  >
                    <ReadingRows rows={of} />
                  </ListGroup>
                )
              )
            })
          }
        >
          {isUnread(items) ? (
            <BlockFailed what="reading" onRetry={() => void items.refetch()} />
          ) : items.isPending ? (
            <SkeletonRows />
          ) : rows.length === 0 ? (
            <NoneFound onClear={clear}>{noneWords('item', text.text, filtered)}</NoneFound>
          ) : (
            <MoreRows {...moreOf(items, rows.length)} />
          )}
        </ListTable>
      )}
    </AreaPage>
  )
}
