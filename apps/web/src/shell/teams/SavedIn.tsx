import { TEAM_REFUSALS, type WorkspaceId } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { MakeOnce } from '../../platform/forms/saves'
import { ApiError } from '../../platform/http/api'
import { isElsewhere, space } from '../../platform/http/space'
import { label } from '../../platform/ui/formStyles'
import { ExpandIcon, PrivateIcon, TeamIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { MenuTick } from '../../platform/ui/MenuTick'
import { useUndo } from '../../platform/ui/undo'
import { meKey, meQuery } from '../auth/useMe'
import { TEAM_TEXT, TEAM_TINT } from './TeamMark'
import { useGoToSpace, useSpace } from './useSpace'

/** The control, for a form that was sent to a team the person is not in any more. */
export const SAVED_IN_ID = 'saved-in'

/** The account as the page has it: a form that opens does not ask who is signed in again. */
const useKnownTeams = () => useQuery({ ...meQuery(), refetchOnMount: false }).data?.teams

/** What the teams were called, to still name one that the account does not have any more. */
const names = new Map<WorkspaceId, string>()

/**
 * Where a form says that the new thing goes. `isOut`: to a team that the person was taken out of
 * since; it then goes nowhere until they choose, and never to another workspace by itself.
 */
export function useGoesTo(team: WorkspaceId | null) {
  // Just after a sign-in the teams are not read yet.
  const teams = useKnownTeams()
  for (const t of teams ?? []) names.set(t.id, t.name)
  const to = team === null ? null : teams?.find((t) => t.id === team)
  return {
    team: to ?? null,
    name: team === null ? 'Private' : (to?.name ?? names.get(team) ?? 'that team'),
    isOut: isElsewhere(team) && teams !== undefined && !to,
    /** Whether there is more than the private workspace to choose from. */
    hasTeams: (teams?.length ?? 0) > 0,
  }
}

const SIZE = {
  /** In the line of Capture. */
  small: { box: 'h-6 gap-1.5 px-2 text-meta', icon: 12 },
  form: { box: 'h-7 gap-1.5 px-2 text-ui max-lg:tap', icon: 14 },
  /** In Capture on a phone. */
  phone: { box: 'h-11 gap-1.5 px-2.5 text-ui', icon: 14 },
}

/**
 * The workspace that a new thing goes to. On the private workspace's page it is chosen from that
 * and the teams; on a team's page it is the team, said and not changed. Nothing for an account
 * without a team.
 */
export function SavedInChip({
  value,
  onChange,
  size = 'form',
}: {
  value: WorkspaceId | null
  /** Without it, what it is made for settles where it goes. */
  onChange?: ((team: WorkspaceId | null) => void) | undefined
  size?: keyof typeof SIZE
}) {
  const teams = useKnownTeams()
  const here = useSpace()
  const { team, name, hasTeams } = useGoesTo(value)
  if (!space.team && value === null && !hasTeams) return null
  const { box, icon } = SIZE[size]
  const look = `inline-flex min-w-0 items-center rounded-control font-medium ${box}`
  const shown = space.team ? here?.team : team
  if (space.team || !onChange)
    return (
      <span
        data-saved-in
        className={`${look} max-w-40 shrink-0 ${shown ? `border ${TEAM_TINT[shown.color]}` : 'bg-project-bg text-project-t'}`}
      >
        {shown ? (
          <TeamIcon size={icon} aria-hidden="true" className="shrink-0" />
        ) : (
          <PrivateIcon size={icon} aria-hidden="true" className="shrink-0" />
        )}
        <span title={shown?.name} className="truncate text-ink">
          {shown?.name ?? 'Private'}
        </span>
      </span>
    )
  const Icon = value === null ? PrivateIcon : TeamIcon
  return (
    // The id is not the button's own: the menu finds its button by that, to give the focus back.
    <span id={SAVED_IN_ID} className="inline-flex min-w-0 shrink-0">
      {/* Not modal: in a dialog a modal list takes every press for the dialog's scrim. */}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          aria-label={`Saved in: ${name}`}
          className={`${look} max-w-40 shrink-0 border ${
            team
              ? TEAM_TINT[team.color]
              : value === null
                ? 'border-transparent bg-project-bg text-project-t'
                : 'border-stop text-stop-t'
          }`}
        >
          <Icon size={icon} aria-hidden="true" className="shrink-0" />
          <span className="truncate text-ink">{name}</span>
          <ExpandIcon size={12} aria-hidden="true" className="shrink-0" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <MenuContent align="start" sideOffset={6} className={`${MENU_SURFACE} max-w-70`}>
            <DropdownMenu.RadioGroup value={value ?? ''}>
              {[{ id: null, name: 'Private', color: null }, ...(teams ?? [])].map((t) => (
                <DropdownMenu.RadioItem
                  key={t.id ?? ''}
                  value={t.id ?? ''}
                  onSelect={() => {
                    if (t.id !== value) onChange(t.id)
                  }}
                  className={`${MENU_ITEM} font-medium aria-checked:bg-select`}
                >
                  {t.color ? (
                    <TeamIcon
                      size={16}
                      aria-hidden="true"
                      className={`shrink-0 ${TEAM_TEXT[t.color]}`}
                    />
                  ) : (
                    <PrivateIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
                  )}
                  <span title={t.name} className="truncate">
                    {t.name}
                  </span>
                  {t.id === value && <MenuTick />}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </MenuContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  )
}

/** Said under the control: the team it was to go to is closed to the person. */
export function OutOfChosen({ value }: { value: WorkspaceId | null }) {
  const { isOut, name } = useGoesTo(value)
  if (!isOut) return null
  return (
    <p role="alert" className="text-meta text-stop-t">
      You are not in {name} any more. Choose where this goes.
    </p>
  )
}

/**
 * The first line of a New form: the workspace that the thing goes to, and beside it what picks the
 * project there. For an account without a team it is that picker alone.
 */
export function SavedIn({
  value,
  onChange,
  children,
}: {
  value: WorkspaceId | null
  onChange?: ((team: WorkspaceId | null) => void) | undefined
  children?: ReactNode
}) {
  const { hasTeams } = useGoesTo(value)
  if (!space.team && value === null && !hasTeams) return children
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className={`${label} shrink-0`}>Goes to</span>
          <SavedInChip value={value} onChange={onChange} />
        </span>
        {children}
      </div>
      <OutOfChosen value={value} />
    </div>
  )
}

/**
 * Says that a thing made from the private page is in a team, and opens it there. In place of Undo:
 * the page that it would be seen on is another one.
 */
export function useSayInTeam(): (team: WorkspaceId, path: string, more?: string | null) => void {
  const say = useUndo()
  const goTo = useGoToSpace()
  return (team, path, more) =>
    say.tell(`Added to ${names.get(team) ?? 'the team'}${more ? `. ${more}` : ''}`, {
      label: 'Open',
      onPress: () => void goTo(team, path),
    })
}

/**
 * Sends what a form writes. Refused as the person is not in that team any more, the account is read
 * again, so the form says so.
 */
export function useWriteIn(): <T>(write: () => Promise<T>) => Promise<T> {
  const qc = useQueryClient()
  return async (write) => {
    try {
      return await write()
    } catch (error) {
      if (error instanceof ApiError && error.type === TEAM_REFUSALS.notAMember)
        void qc.invalidateQueries({ queryKey: meKey })
      throw error
    }
  }
}

/**
 * Asked under an id for each workspace: one that may be in the first is never changed in the next.
 */
export const makeIn =
  (team: WorkspaceId | null, make: MakeOnce): MakeOnce =>
  (what, create, change) =>
    make(isElsewhere(team) ? `${what}:${team}` : what, create, change)

/** The workspace of a request, as `call` takes it: none for the one of the page. */
export const workspaceOf = (team: WorkspaceId | null) => (team ? { workspace: team } : {})
