import {
  type Deletion,
  type DeletionId,
  DELETION_REFUSALS,
  RESTORE_DAYS,
  userId,
} from '@ctws/contracts'
import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../platform/http/api'
import { isUnread } from '../../platform/http/gone'
import { refusalText } from '../../platform/http/retry'
import { space } from '../../platform/http/space'
import { ActionMenu } from '../../platform/ui/ActionMenu'
import { BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { Button } from '../../platform/ui/Button'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { focusAfterSaved, pageTitle } from '../../platform/ui/focusAfter'
import { isFocusFree } from '../../platform/ui/focusFree'
import { ByKindIcon, DeleteIcon, TeamIcon } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'
import { useUndo } from '../../platform/ui/undo'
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
  useAddress,
  useListText,
} from '../lists'
import { useMe } from '../auth'
import { useNameOf, WhoMark } from '../teams/MadeBy'
import { TeamTag } from '../teams/TeamMark'
import { deleteForEver, deletionKeys, deletionPagesQuery, emptyDeletions } from './api'
import { deletedIcon } from './DeletedMark'
import { type DeletedOf, deletedTable, DeletionRow, MORE, RESTORE } from './DeletionRow'
import { useRestore, useSayBack, useSayBackAlready } from './useRestore'
import {
  DELETED_WORDS,
  KINDS,
  emptiedWords,
  emptyQuestion,
  forEverQuestion,
  goneWords,
} from './words'

const TITLE = 'Recently deleted'

/**
 * What was deleted in the last days, in the settings: each brought back with one press, or deleted
 * for ever. In a team each says who deleted it, and only the owner deletes for ever.
 */
export function RecentlyDeleted() {
  const phone = usePhone()
  const [params, change] = useAddress()
  const text = useListText()
  const kind = KINDS.find((k) => k === params.get('kind')) ?? null
  const by = space.team === null ? null : (userId.safeParse(params.get('by')).data ?? null)
  const me = useMe().data
  const team = me?.teams.find((t) => t.id === space.team)
  const of: DeletedOf = space.team === null ? 'own' : team?.role === 'owner' ? 'owner' : 'member'
  const canEmpty = of !== 'member'
  const nameOf = useNameOf()
  const list = useInfiniteQuery(
    deletionPagesQuery({
      ...(text.text && { q: text.text }),
      ...(kind && { type: kind }),
      ...(by && { by }),
    }),
  )
  const first = list.data?.pages[0]
  const rows = list.data?.pages.flatMap((p) => p.deletions) ?? []
  const all = first?.all
  // The reader first, then the others by name.
  const people = [...(first?.people ?? [])].sort(
    (a, b) => Number(b.id === me?.id) - Number(a.id === me?.id),
  )
  const whose = people.find((one) => one.id === by)
  const [asking, setAsking] = useState<Deletion | 'all' | null>(null)
  const [restoring, setRestoring] = useState<ReadonlySet<DeletionId>>(new Set())
  const say = useUndo()
  const sayBack = useSayBack()
  const sayBackAlready = useSayBackAlready()
  const restore = useRestore()

  // The focus moves on once the row has gone from the list, and its question from the page.
  const leaving = useRef(new Map<DeletionId, () => void>())
  useEffect(() => {
    if (asking || leaving.current.size === 0) return
    const there = new Set(rows.map((r) => r.id))
    for (const [id, go] of leaving.current)
      if (!there.has(id)) {
        leaving.current.delete(id)
        // After the closed question has given the focus back.
        setTimeout(go)
      }
  })

  const bringBack = (d: Deletion, row: HTMLElement | null) => {
    if (restoring.has(d.id)) return
    const isBusy = (busy: boolean) =>
      setRestoring((was) => new Set(busy ? [...was, d.id] : [...was].filter((id) => id !== d.id)))
    isBusy(true)
    leaving.current.set(d.id, focusAfterSaved(row, `[${RESTORE}]`))
    void restore({
      id: d.id,
      name: d.title,
      owner: d.in?.title || null,
      onBack: (back) => {
        isBusy(false)
        sayBack(back)
      },
      onFailed: () => isBusy(false),
    })
  }

  const drop = useMutation({
    mutationFn: (d: Deletion) => deleteForEver(d.id),
    meta: { changes: [], awaits: [deletionKeys.all], ownsError: true },
    onSuccess: (_, d) => {
      setAsking(null)
      say.note(goneWords(d.title))
    },
    onError: (e, d) => {
      setAsking(null)
      if (e instanceof ApiError && e.type === DELETION_REFUSALS.isBack) return sayBackAlready(d)
      // Gone already: what was asked for.
      if (e instanceof ApiError && e.status === 404) return say.note(goneWords(d.title))
      say.failed(() => drop.mutate(d), refusalText(e), `Couldn’t delete ${d.title}.`)
    },
  })
  const empty = useMutation({
    mutationFn: emptyDeletions,
    meta: { changes: [], awaits: [deletionKeys.all], ownsError: true },
    onSuccess: ({ count }) => {
      setAsking(null)
      say.note(emptiedWords(count))
      setTimeout(() => {
        if (isFocusFree(null)) pageTitle()?.focus()
      })
    },
    onError: (e, seen) => {
      setAsking(null)
      say.failed(() => empty.mutate(seen), refusalText(e), `Couldn’t empty ${TITLE}.`)
    },
  })
  /** The row the question is about. */
  const asked = useRef<HTMLElement | null>(null)
  const forEver = (d: Deletion) => {
    leaving.current.set(d.id, focusAfterSaved(asked.current, `[${MORE}] button, button[${MORE}]`))
    drop.mutate(d)
  }

  const askEmpty = () => {
    // Of one thing the question names it.
    const one = all === 1 ? rows[0] : undefined
    if (one) asked.current = document.querySelector(`[data-deletion="${one.id}"]`)
    setAsking(one ?? 'all')
  }
  const clear = () => change({ q: null, kind: null, by: null })
  const none = all === 0
  const isNarrowed = !none && (kind !== null || by !== null || text.text !== '')
  return (
    <div className="max-w-[900px]">
      <AreaPage
        title={TITLE}
        total={all}
        words={['deleted thing', 'deleted things']}
        about={
          <p className="flex items-center gap-2 max-lg:flex-col max-lg:items-start">
            {team && <TeamTag team={team} />}
            {`Things stay here for ${RESTORE_DAYS} days. After that they are gone for ever.`}
          </p>
        }
        more={
          phone &&
          canEmpty &&
          !none &&
          all !== undefined && (
            <ActionMenu
              label="More"
              about={{ title: TITLE }}
              groups={[[{ label: 'Empty…', icon: DeleteIcon, danger: true, run: askEmpty }]]}
            />
          )
        }
        search={none ? undefined : { label: 'Find a deleted thing', ...text }}
        filters={
          !none && (
            <>
              <FilterPop
                icon={ByKindIcon}
                name="Kind"
                value={kind && DELETED_WORDS[kind].many}
                onRemove={() => change({ kind: null })}
              >
                {(close) => (
                  <FilterChoices
                    current={kind}
                    choices={KINDS.flatMap((k) => {
                      const count = first?.kinds.find((of) => of.type === k)?.count
                      if (count === undefined && k !== kind) return []
                      return [
                        {
                          value: k,
                          label: DELETED_WORDS[k].many,
                          icon: deletedIcon(k),
                          count: count ?? 0,
                        },
                      ]
                    })}
                    onPick={(picked) => {
                      change({ kind: picked })
                      close()
                    }}
                  />
                )}
              </FilterPop>
              {of !== 'own' && (
                <FilterPop
                  icon={TeamIcon}
                  name="Person"
                  value={by && (whose ? nameOf(whose) : first ? 'Somebody else' : '')}
                  onRemove={() => change({ by: null })}
                >
                  {(close) => (
                    <FilterChoices
                      current={by}
                      choices={people.map((one) => ({
                        value: one.id,
                        label: nameOf(one),
                        mark: <WhoMark who={one} />,
                        count: one.count,
                      }))}
                      onPick={(picked) => {
                        change({ by: picked })
                        close()
                      }}
                    />
                  )}
                </FilterPop>
              )}
            </>
          )
        }
        end={
          !phone &&
          canEmpty &&
          !none && (
            <Button
              look="destructive"
              className="shrink-0 lg:h-7"
              disabled={all === undefined}
              onClick={askEmpty}
            >
              Empty…
            </Button>
          )
        }
        narrowed={
          isNarrowed
            ? { shown: list.isPlaceholderData ? undefined : first?.total, onClear: clear }
            : null
        }
      >
        {none ? (
          <p className="text-ui text-ink">Nothing deleted in the last {RESTORE_DAYS} days.</p>
        ) : (
          <ListTable
            label={TITLE}
            {...deletedTable(of)}
            rows={
              !isUnread(list) &&
              rows.length > 0 && (
                <ListGroup>
                  {rows.map((d) => (
                    <DeletionRow
                      key={d.id}
                      deletion={d}
                      of={of}
                      busy={restoring.has(d.id)}
                      onRestore={(row) => bringBack(d, row)}
                      onForEver={(row) => {
                        asked.current = row
                        setAsking(d)
                      }}
                    />
                  ))}
                </ListGroup>
              )
            }
          >
            {isUnread(list) ? (
              <BlockFailed phrase="what you deleted" onRetry={() => void list.refetch()} />
            ) : list.isPending ? (
              <SkeletonRows />
            ) : rows.length === 0 ? (
              <NoneFound onClear={clear}>{noneWords('deleted thing', text.text, false)}</NoneFound>
            ) : (
              <MoreRows {...moreOf(list, rows.length)} />
            )}
          </ListTable>
        )}
      </AreaPage>
      {asking !== null && (
        <DeleteConfirm
          label={asking === 'all' ? `Empty ${TITLE}` : `Delete ${asking.title} for ever`}
          message={
            asking === 'all'
              ? emptyQuestion(all ?? 0, (all ?? 0) - (first?.total ?? 0))
              : forEverQuestion(asking)
          }
          confirm="Delete for ever"
          busy={drop.isPending || empty.isPending}
          onConfirm={() => {
            if (asking !== 'all') forEver(asking)
            else if (first?.newest) empty.mutate({ upTo: first.newest, count: first.all })
          }}
          onCancel={() => setAsking(null)}
        />
      )}
    </div>
  )
}
