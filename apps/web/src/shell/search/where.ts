import { useHasSwitch } from '../teams/WorkspaceSwitch'
import { useSpace } from '../teams/useSpace'

/** How search says where it looks: an account in a team has more than one place to look in. */
export function useSearchWords(): { title: string; box: string; inWhere: string } {
  const here = useSpace()
  const isSaid = useHasSwitch()
  if (!here || !isSaid)
    return { title: 'Search everything', box: 'Search, or type > for actions', inWhere: '' }
  const title = `Search ${here.team?.name ?? 'Private'}`
  return {
    title,
    box: `${title}, or type > for actions`,
    inWhere: ` in ${here.team?.name ?? 'your private workspace'}`,
  }
}
