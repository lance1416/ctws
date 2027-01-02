import { useLocation } from 'react-router-dom'
import { addressIn } from '../../platform/http/space'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { PrivateIcon } from '../../platform/ui/icons'
import { useGoToSpace, useSpace } from '../teams/useSpace'
import type { PageHandle } from './page'

const useTitle = () => `Not in ${useSpace()?.team?.name ?? 'this team'}`

/** At a team's address, a page that only the private workspace has: where it is, and the way there. */
export function NotInTeam() {
  const title = useTitle()
  const { pathname, search, hash } = useLocation()
  const goTo = useGoToSpace()
  const path = pathname + search + hash
  return (
    <div className="flex flex-1 items-start justify-center p-6 max-lg:p-0 lg:pt-16">
      <section
        aria-label={title}
        className="flex w-full max-w-xl items-start gap-3.5 rounded-container border border-line bg-panel p-5"
      >
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-control bg-hover text-muted"
        >
          <PrivateIcon size={16} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <h1 tabIndex={-1} className="text-subject wrap-anywhere text-ink focus:outline-none">
            {title}
          </h1>
          <p className="text-ui text-muted">This is in your private workspace.</p>
          <a
            href={addressIn(null, path)}
            onClick={(e) => {
              // A press that opens another tab or window is the browser's.
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
              e.preventDefault()
              void goTo(null, path)
            }}
            className={`${BUTTON.secondary} mt-3`}
          >
            Open it there
          </a>
        </div>
      </section>
    </div>
  )
}

export const notInTeam: PageHandle = { useCrumbs: () => [{ label: useTitle(), icon: PrivateIcon }] }
