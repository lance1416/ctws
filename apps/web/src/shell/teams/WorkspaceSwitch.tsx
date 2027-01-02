import type { ProjectColor, WorkspaceId } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { type MouseEvent, type ReactNode, useState } from 'react'
import { addressIn, space } from '../../platform/http/space'
import { ExpandIcon, ManageIcon, PrivateIcon, TeamIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { MenuTick } from '../../platform/ui/MenuTick'
import { useMe } from '../auth/useMe'
import { settingsPath } from '../settings/paths'
import { useGoToSpace, useSpace } from './useSpace'

/** Lookups, not templates: Tailwind only emits classes it can see. */
const TEXT: Record<ProjectColor, string> = {
  blue: 'text-project-blue',
  amber: 'text-project-amber',
  green: 'text-project-green',
  violet: 'text-project-violet',
  red: 'text-project-red',
  olive: 'text-project-olive',
  teal: 'text-project-teal',
  pink: 'text-project-pink',
}
const EDGE: Record<ProjectColor, string> = {
  blue: 'border-project-blue',
  amber: 'border-project-amber',
  green: 'border-project-green',
  violet: 'border-project-violet',
  red: 'border-project-red',
  olive: 'border-project-olive',
  teal: 'border-project-teal',
  pink: 'border-project-pink',
}
/** The tint as a picture over the bar's own colour, which shows through it. */
const TINT: Record<ProjectColor, string> = {
  blue: 'from-project-blue/15 to-project-blue/15',
  amber: 'from-project-amber/15 to-project-amber/15',
  green: 'from-project-green/15 to-project-green/15',
  violet: 'from-project-violet/15 to-project-violet/15',
  red: 'from-project-red/15 to-project-red/15',
  olive: 'from-project-olive/15 to-project-olive/15',
  teal: 'from-project-teal/15 to-project-teal/15',
  pink: 'from-project-pink/15 to-project-pink/15',
}

/** The look of the bar that the switch is in: a team's colour and a line of it below, or the plain bar. */
export function useSpaceBar(): string {
  const team = useSpace()?.team
  return team
    ? `border-b-2 bg-chrome bg-linear-to-r ${EDGE[team.color]} ${TINT[team.color]}`
    : 'border-b border-line bg-chrome'
}

/** Whether the account has more than its private workspace: without a team there is no switch. */
export function useHasSwitch(): boolean {
  const teams = useMe().data?.teams as readonly unknown[] | undefined
  const here = useSpace()
  return here !== null && (here.team !== null || (teams?.length ?? 0) > 0)
}

/** Which workspace the page is of, and the way to the others, each at its Workbench. */
export function WorkspaceSwitch({ isBar = false }: { isBar?: boolean }) {
  const me = useMe().data
  const here = useSpace()
  const isShown = useHasSwitch()
  const goTo = useGoToSpace()
  const [isOpen, setIsOpen] = useState(false)
  if (!me || !here || !isShown) return null
  const { team } = here
  /** A press that opens another tab or window is the browser's. */
  const choose = (e: MouseEvent, go?: () => void) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    setIsOpen(false)
    go?.()
  }
  const way = (id: WorkspaceId | null) => ({
    id,
    onPress: (e: MouseEvent) => choose(e, id === space.team ? undefined : () => void goTo(id)),
  })
  const Icon = team ? TeamIcon : PrivateIcon
  const name = team?.name ?? 'Private'
  const frame = isBar
    ? 'h-11 -ml-2 px-2 hover:bg-hover'
    : `h-7.5 border px-2.5 ${team ? `${EDGE[team.color]} bg-on-tint` : 'border-line-strong bg-panel'} hover:bg-hover`
  return (
    <DropdownMenu.Root open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenu.Trigger
        aria-label={`Workspace: ${name}`}
        className={`flex min-w-0 items-center gap-2 rounded-control text-ui font-medium text-ink ${frame} ${isBar ? 'max-w-full' : 'max-w-56 shrink-0'}`}
      >
        <Icon
          size={16}
          aria-hidden="true"
          className={`shrink-0 ${team ? TEXT[team.color] : 'text-muted'}`}
        />
        <span className="truncate">{name}</span>
        <ExpandIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={6} className={`${MENU_SURFACE} w-70`}>
          <DropdownMenu.RadioGroup value={space.team ?? ''}>
            <Workspace {...way(null)}>
              <PrivateIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
              <span className="truncate">Private</span>
            </Workspace>
            {me.teams.map((t) => (
              <Workspace key={t.id} {...way(t.id)}>
                <TeamIcon size={16} aria-hidden="true" className={`shrink-0 ${TEXT[t.color]}`} />
                <span className="truncate">{t.name}</span>
              </Workspace>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item asChild className={MENU_ITEM}>
            <a
              href={settingsPath('teams')}
              onClick={(e) => choose(e, () => void goTo(null, settingsPath('teams')))}
            >
              <ManageIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
              Manage teams
            </a>
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function Workspace({
  id,
  onPress,
  children,
}: {
  id: WorkspaceId | null
  onPress: (e: MouseEvent) => void
  children: ReactNode
}) {
  const isHere = id === space.team
  return (
    <DropdownMenu.RadioItem
      value={id ?? ''}
      asChild
      className={`${MENU_ITEM} font-medium aria-checked:bg-select`}
    >
      <a href={addressIn(id, '/')} onClick={onPress}>
        {children}
        {isHere && <MenuTick />}
      </a>
    </DropdownMenu.RadioItem>
  )
}
