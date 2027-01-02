import { useSpaceBar, useHasSwitch, WorkspaceSwitch } from '../teams/WorkspaceSwitch'

/** The phone's bar at the top of each page: which workspace it is of. None without a team. */
export function SpaceBar() {
  const look = useSpaceBar()
  const isShown = useHasSwitch()
  if (!isShown) return null
  return (
    <div data-space-bar className={`flex h-12 items-center px-4 ${look}`}>
      <WorkspaceSwitch isBar />
    </div>
  )
}
