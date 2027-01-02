import {
  api,
  NO_ACCOUNT,
  TRACED,
  type TraceLine,
  type TraceQuery,
  type TraceResponse,
  userId,
} from '@ctws/contracts'
import { type UseInfiniteQueryResult, useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { call } from '../../platform/http/api'
import { isUnread } from '../../platform/http/gone'
import { ymd } from '../../platform/time/dates'
import { BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { Button } from '../../platform/ui/Button'
import { ByKindIcon, KIND_ICON, TRACED_ICON } from '../../platform/ui/icons'
import { useAccountToday, useMe, useTimeZone } from '../auth'
import {
  AreaPage,
  FilterChip,
  FilterChoices,
  FilterPop,
  inGroups,
  ListGroup,
  listPages,
  ListTable,
  NoneFound,
  noneWords,
  useAddress,
  useListText,
} from '../lists'
import { AccountMark, SignInLine, signInTable } from './SignInLine'
import { aboutWords, accountWords, dayHead, TRACED_WORDS, UNKNOWN_ACCOUNT } from './signInWords'

const TITLE = 'Sign-ins'

const tracePages = (asked: Pick<TraceQuery, 'q' | 'what' | 'account'>) =>
  listPages(['trace', asked], (cursor, signal) =>
    call(api.admin.trace, { query: { ...asked, ...cursor } }, { signal }),
  )

/** Who signed in to the server, and who let whom into a team, from where: for its admin. */
export function SignInsSection() {
  const [params, change] = useAddress()
  const text = useListText()
  const what = TRACED.find((one) => one === params.get('what')) ?? null
  const asked = params.get('account')
  const account = asked === NO_ACCOUNT ? NO_ACCOUNT : (userId.safeParse(asked).data ?? null)
  const me = useMe().data?.id
  const list = useInfiniteQuery(
    tracePages({
      ...(text.text && { q: text.text }),
      ...(what && { what }),
      ...(account && { account }),
    }),
  )
  const first = list.data?.pages[0]
  const lines = list.data?.pages.flatMap((p) => p.lines) ?? []
  const refused = first?.whats.find((one) => one.what === 'sign_in_refused')?.count ?? 0
  const isRefused = what === 'sign_in_refused'
  const place = (value: string) => (value === me ? 0 : value === NO_ACCOUNT ? 2 : 1)
  const accounts = (first?.accounts ?? [])
    .map(({ account: who, count }) => ({
      value: who?.id ?? NO_ACCOUNT,
      label: who ? accountWords(who, me) : UNKNOWN_ACCOUNT,
      ...(who && { mark: <AccountMark who={who} /> }),
      count,
    }))
    // The reader first and the unknown last, the others by name.
    .sort((a, b) => place(a.value) - place(b.value) || a.label.localeCompare(b.label, 'en'))

  const clear = () => change({ q: null, what: null, account: null })
  const isNarrowed = what !== null || account !== null || text.text !== ''
  const none = first?.all === 0
  // With nothing asked for and nothing read, there is nothing that a tool could do.
  const hasTools = !none && (isNarrowed || !isUnread(list))
  return (
    <AreaPage
      title={TITLE}
      total={first?.all}
      words={['sign-in', 'sign-ins']}
      about={<p>{aboutWords(first?.isFull ?? false)}</p>}
      search={
        hasTools ? { label: 'Find an account or an address', wide: true, ...text } : undefined
      }
      filters={
        hasTools && (
          <>
            <FilterPop
              icon={ByKindIcon}
              name="What"
              value={what && !isRefused ? TRACED_WORDS[what] : null}
              onRemove={() => change({ what: null })}
            >
              {(close) => (
                <FilterChoices
                  current={what}
                  choices={TRACED.flatMap((value) => {
                    const count = first?.whats.find((one) => one.what === value)?.count
                    if (count === undefined && value !== what) return []
                    const label = TRACED_WORDS[value]
                    return [{ value, label, icon: TRACED_ICON[value], count: count ?? 0 }]
                  })}
                  onPick={(picked) => {
                    change({ what: picked })
                    close()
                  }}
                />
              )}
            </FilterPop>
            <FilterPop
              icon={KIND_ICON.person}
              name="Account"
              value={
                account &&
                (accounts.find((one) => one.value === account)?.label ??
                  (first ? 'Somebody else' : ''))
              }
              onRemove={() => change({ account: null })}
            >
              {(close) => (
                <FilterChoices
                  current={account}
                  choices={accounts}
                  onPick={(picked) => {
                    change({ account: picked })
                    close()
                  }}
                />
              )}
            </FilterPop>
            <FilterChip
              icon={TRACED_ICON.sign_in_refused}
              count={first && refused}
              on={isRefused}
              onToggle={() => change({ what: isRefused ? null : 'sign_in_refused' })}
            >
              Refused
            </FilterChip>
          </>
        )
      }
      narrowed={
        isNarrowed && !none
          ? {
              shown: list.isPlaceholderData ? undefined : first?.total,
              ...(first && { says: `${number(first.total)} of ${number(first.all)}` }),
              onClear: clear,
            }
          : null
      }
    >
      {none ? (
        <p className="text-ui text-ink">Nothing in the last 90 days.</p>
      ) : (
        <ListTable
          label={TITLE}
          {...(isUnread(list) ? {} : signInTable)}
          rows={first && lines.length > 0 && <Days lines={lines} days={first.days} />}
        >
          {isUnread(list) ? (
            <BlockFailed what="sign-ins" onRetry={() => void list.refetch()} />
          ) : list.isPending ? (
            <SkeletonRows />
          ) : (
            lines.length === 0 && (
              <NoneFound onClear={clear}>
                {noneWords('sign-in', text.text, what !== null || account !== null)}
              </NoneFound>
            )
          )}
        </ListTable>
      )}
      {!list.isPlaceholderData && <ShowMore list={list} shown={lines.length} />}
    </AreaPage>
  )
}

const number = (n: number) => n.toLocaleString('en-US')

/** The lines under their days, each with how many it has, also of those that are not read yet. */
function Days({ lines, days }: { lines: readonly TraceLine[]; days: TraceResponse['days'] }) {
  const zone = useTimeZone()
  const today = useAccountToday()
  const groups = inGroups(lines, (line) => ymd(new Date(line.at), zone))
  return groups.map(({ head: day, rows }) => (
    <ListGroup
      key={day}
      head={dayHead(day, today)}
      count={days.find((one) => one.day === day)?.count}
    >
      {rows.map((line) => (
        <SignInLine key={line.id} line={line} />
      ))}
    </ListGroup>
  ))
}

/** How many of the lines are on the page, and the next ones with one press. */
function ShowMore({
  list,
  shown,
}: {
  list: UseInfiniteQueryResult<{ pages: TraceResponse[] }>
  shown: number
}) {
  const words = useRef<HTMLParagraphElement>(null)
  const pressed = useRef(false)
  const { data, hasNextPage, isFetchingNextPage, isFetchNextPageError } = list
  // With the last of them the button goes: what it says takes the focus that it had.
  useEffect(() => {
    if (hasNextPage || !pressed.current) return
    pressed.current = false
    words.current?.focus({ preventScroll: true })
  }, [hasNextPage])
  const total = data?.pages[0]?.total ?? 0
  if (!data || (!hasNextPage && data.pages.length === 1)) return null
  return (
    <div className="flex flex-wrap items-center gap-3.5 text-ui text-muted">
      <p ref={words} tabIndex={-1} role="status" className="outline-none">
        {isFetchNextPageError && <span className="text-stop-t">Couldn’t load the rest. </span>}
        {number(shown)} of {number(Math.max(total, shown))} shown
      </p>
      {hasNextPage && (
        <Button
          look="secondary"
          className="bg-panel lg:h-7"
          aria-disabled={isFetchingNextPage}
          onClick={() => {
            pressed.current = true
            if (!isFetchingNextPage) void list.fetchNextPage()
          }}
        >
          {isFetchingNextPage ? 'Loading…' : isFetchNextPageError ? 'Try again' : 'Show more'}
        </Button>
      )}
    </div>
  )
}
