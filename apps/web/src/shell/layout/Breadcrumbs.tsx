import { Link, useLocation } from 'react-router-dom'
import { OneLine } from '../../platform/ui/OneLine'
import { CollapseIcon } from '../../platform/ui/icons'
import { usePage, type Crumbs } from './page'
import { placeOf, type Place } from './places'
import { useHasSwitch } from '../teams/WorkspaceSwitch'
import { KIND_TEXT } from '../../platform/ui/kinds'

/**
 * Where you are: the module, with its icon and name, then the thing that is open. The
 * module comes from the address; the thing from what the page's route says of itself.
 */
export function Breadcrumbs() {
  const { pathname } = useLocation()
  const place = placeOf(pathname)
  const page = usePage('useCrumbs')
  // Beside the switch there is less room: the place is cut too, to its icon and a “…” at the least.
  const isNarrow = useHasSwitch()
  return (
    <nav aria-label="Location" className="flex min-w-0 items-center gap-1.5 text-ui text-muted">
      {place && (
        <Link
          to={place.to}
          className={`flex items-center gap-1.5 hover:text-ink ${isNarrow ? 'min-w-9' : 'shrink-0'}`}
        >
          <place.icon
            size={14}
            aria-hidden="true"
            className={`shrink-0 ${place.kind ? KIND_TEXT[place.kind] : ''}`}
          />
          <span className="truncate">{place.label}</span>
        </Link>
      )}
      {/* Keyed by the route, so the page's hook is always the same one in a mounted trail. */}
      {page && <Here key={page.id} place={place} useCrumbs={page.value} />}
    </nav>
  )
}

function Here({ place, useCrumbs }: { place: Place | null; useCrumbs: () => Crumbs }) {
  const crumbs = useCrumbs()
  const here = crumbs.at(-1)
  if (!here || here.label === place?.label) return null
  // A page outside the icon bar's places names the way to it itself: Account, then the report.
  const steps = place
    ? []
    : crumbs.slice(0, -1).flatMap((c) => ('to' in c ? [c as { label: string; to: string }] : []))
  return (
    <>
      {steps.map((step, i) => (
        <span key={step.to} className="flex shrink-0 items-center gap-1.5">
          {i > 0 && <CollapseIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />}
          <Link to={step.to} className="hover:text-ink">
            {step.label}
          </Link>
        </span>
      ))}
      {(place || steps.length > 0) && (
        <CollapseIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
      )}
      <span aria-current="page" className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
        {!place && steps.length === 0 && 'icon' in here && here.icon && (
          <here.icon size={14} aria-hidden="true" className="shrink-0 text-muted" />
        )}
        <OneLine>{here.label}</OneLine>
      </span>
    </>
  )
}
