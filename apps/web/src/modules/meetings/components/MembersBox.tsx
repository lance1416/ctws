import type { MeetingOccurrence, UserId, Who, WorkspaceId } from '@ctws/contracts'
import { useState, type ReactNode } from 'react'
import type { InBox } from '../../../platform/forms/ValueBox'
import { ValueWindow } from '../../../platform/forms/ValueWindow'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { boxed } from '../../../platform/ui/formStyles'
import { ExpandIcon } from '../../../platform/ui/icons'
import { Segmented } from '../../../platform/ui/Segmented'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { useMe } from '../../../shell/auth'
import {
  meFirst,
  PersonMark,
  personName,
  ThisTeamIcon,
  useMembers,
  usePersonShort,
} from '../../../shell/teams'
import type { MeetingMembers } from '../hooks/useMeetingForm'

/** As many as the server takes one by one. */
const MOST = 50

const ROW =
  'flex min-h-9 items-center gap-2.5 px-1 text-ui text-ink max-lg:min-h-11 max-lg:text-prose'

/** The window that says who of the team attends: all of it, whoever joins, or those ticked. */
function useMembersWindow(
  team: WorkspaceId,
  start: MeetingMembers,
  save: (next: MeetingMembers) => void,
  isOpen = true,
) {
  const me = useMe().data?.id
  const begin = { isAll: start === 'team', picked: start === 'team' ? (me ? [me] : []) : start }
  const [{ isAll, picked }, setValue] = useState<{ isAll: boolean; picked: readonly UserId[] }>(
    begin,
  )
  const setPicked = (next: readonly UserId[]) => setValue({ isAll, picked: next })
  // "Whole team" needs no names until it is opened.
  const members = useMembers(isOpen || start !== 'team' ? team : null)
  const all = meFirst(members.data ?? [], me)
  // Who has left since is not asked for again.
  const chosen = all.filter((m) => picked.includes(m.id)).map((m) => m.id)
  const isTooMany = !isAll && chosen.length > MOST
  const person = (m: Who): ReactNode => (
    <>
      <PersonMark person={m} size={24} />
      <span title={m.name} className="min-w-0 flex-1 truncate">
        {m.name}
      </span>
      {m.id === me && <span className="shrink-0 text-meta text-muted">You</span>}
    </>
  )
  const window = {
    title: 'Attending',
    // A meeting of nobody is none: with no one ticked there is nothing to set.
    canSet: isAll || (chosen.length > 0 && !isTooMany),
    onSet: () => save(isAll ? 'team' : chosen),
    first: 'form [role="radio"][aria-checked="true"]',
    children: (
      <>
        <Segmented
          label="Who attends"
          picks
          fills
          current={isAll ? 'team' : 'some'}
          segments={[
            { id: 'team', label: 'Whole team' },
            { id: 'some', label: 'Selected members' },
          ]}
          onPick={(id) => setValue({ isAll: id === 'team', picked })}
        />
        {isUnread(members) ? (
          <BlockFailed what="members" onRetry={() => void members.refetch()} />
        ) : !members.data ? (
          <SkeletonRows />
        ) : (
          <ul
            aria-label="Members"
            className="-my-1 flex max-h-[min(18rem,40dvh)] flex-col overflow-y-auto"
          >
            {all.map((m) => (
              <li key={m.id}>
                {isAll ? (
                  <span className={ROW}>{person(m)}</span>
                ) : (
                  <label className={`${ROW} cursor-pointer rounded-control hover:bg-hover`}>
                    <input
                      type="checkbox"
                      aria-label={m.name}
                      checked={chosen.includes(m.id)}
                      onChange={(e) =>
                        setPicked(
                          e.target.checked ? [...chosen, m.id] : chosen.filter((id) => id !== m.id),
                        )
                      }
                      className="size-4 shrink-0 accent-ink"
                    />
                    {person(m)}
                  </label>
                )}
              </li>
            ))}
          </ul>
        )}
        {isTooMany ? (
          <p role="alert" className="px-1 text-meta text-stop-t">
            Select at most {MOST} members, or the whole team.
          </p>
        ) : (
          // Its line stays: a lower window could go to the other side of its button at the press.
          <p className={`px-1 text-meta text-muted ${isAll ? '' : 'invisible'}`}>
            Anyone who joins the team later attends too.
          </p>
        )}
      </>
    ),
  }
  return { window, members: members.data && all, restart: () => setValue(begin) }
}

type Props = {
  team: WorkspaceId
  start: MeetingMembers
  onSet: (next: MeetingMembers) => void
}

/** Who attends a meeting there is, under them on its page. */
export function MembersBox({ box, team, start, onSet }: Props & { box: InBox }) {
  return (
    <ValueWindow
      box={box}
      onClose={() => box.done(true)}
      {...useMembersWindow(team, start, onSet).window}
    />
  )
}

/** Who is to attend a new one. */
export function MembersField({
  team,
  start,
  onSet,
  isWrong,
}: Props & {
  /** The form was refused, as none of those selected is in the team any more. */
  isWrong: boolean
}) {
  const [isOpen, setOpen] = useState(false)
  const me = useMe().data?.id
  const { window, members, restart } = useMembersWindow(team, start, onSet, isOpen)
  const short = usePersonShort()
  const shown = start === 'team' ? [] : members?.filter((m) => start.includes(m.id))
  const said =
    start === 'team'
      ? 'Whole team'
      : // Not read, they are not nobody.
        shown
        ? shown.map((m) => personName(m, me)).join(', ') || 'nobody'
        : 'Selected members'
  return (
    <SetWindow
      {...window}
      // It stands under "Attending" already.
      untitled
      open={isOpen}
      onOpen={() => {
        restart()
        setOpen(true)
      }}
      onClose={() => setOpen(false)}
      trigger={
        <button
          type="button"
          aria-label={`Attending: ${said}`}
          aria-invalid={isWrong || undefined}
          className={`${boxed} flex h-8 w-65 items-center gap-2 max-lg:w-full`}
        >
          {start === 'team' ? (
            <>
              <ThisTeamIcon />
              <span className="flex-1 text-left">Whole team</span>
            </>
          ) : (
            <span className="flex h-5 min-w-0 flex-1 flex-wrap gap-x-4 overflow-hidden">
              {!shown && said}
              {shown?.length === 0 && <span className="text-muted">Choose who attends</span>}
              {shown?.map((m) => (
                <span key={m.id} className="flex h-5 max-w-full min-w-0 items-center gap-2">
                  <PersonMark person={m} />
                  <span className="truncate">{short(m)}</span>
                </span>
              ))}
            </span>
          )}
          <ExpandIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
        </button>
      }
    />
  )
}

/** Who attends, on the meeting's page: all of the team, or each by name. */
export function MembersAttend({ members }: { members: NonNullable<MeetingOccurrence['members']> }) {
  const me = useMe().data?.id
  const now = members.people.length
  if (members.wholeTeam)
    return (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-ui text-ink">Whole team</span>
        <span className="text-meta text-muted">
          {now} {now === 1 ? 'person' : 'people'} now, and anyone who joins later
        </span>
      </span>
    )
  return (
    <ul className="flex min-w-0 flex-col gap-2">
      {meFirst(members.people, me).map((m) => (
        <li key={m.id} className="flex min-h-6 min-w-0 items-center gap-2 text-ui text-ink">
          <PersonMark person={m} size={24} />
          <span title={m.name} className="truncate">
            {personName(m, me)}
          </span>
        </li>
      ))}
      {members.people.length === 0 && <li className="text-ui text-muted">Nobody</li>}
    </ul>
  )
}
