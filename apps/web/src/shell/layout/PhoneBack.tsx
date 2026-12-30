import { type ReactNode, useRef } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { BackIcon } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { useScrolledPast } from '../../platform/ui/useScrolledPast'
import { useRegistry } from '../registry'
import { isForm } from './trail'
import { useCameFrom } from './useTrail'

/** Pages that draw their own way back, beside their own buttons (a person's, a project's, a note's, a day's). */
const OWN_BACK = new Set([
  '/people',
  '/projects',
  '/organisations',
  '/meetings',
  '/notes',
  '/reading',
  '/today',
])

type WayBack = {
  to: string
  label: string
  /** How far back it is in the browser's history; none for a page not come by. */
  steps?: number
}

/**
 * Where a phone's way back goes from a thing's page, and its words: the page it was opened from,
 * by name; opened from outside the app, its kind's list.
 */
function useWayBack(): (WayBack & { kind: string }) | null {
  const from = useCameFrom()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const kinds = useRegistry().kinds
  const [root, ...rest] = pathname.split('/').filter(Boolean)
  const kind = kinds.find((k) => k.to === `/${root}`)
  if (!kind || rest.length === 0 || isForm(pathname)) return null
  return { ...(from ?? { to: kind.back?.(params) ?? kind.to, label: kind.label }), kind: kind.to }
}

/**
 * The way back on a phone, where the desk has the sidebar beside the page. Its forms have Cancel
 * instead.
 */
export function PhoneBack() {
  const back = useWayBack()
  if (!back || OWN_BACK.has(back.kind)) return null
  return <BackLink {...back} className="self-start lg:hidden" />
}

/**
 * The bar over a thing's page on a phone: the way back, and at its right the page's main button and
 * its "…". It stays in sight as the page is scrolled, and comes over the tab bar with a panel that is
 * open in it, whose cover is no higher than the bar is.
 */
export function PhoneBar({ children }: { children?: ReactNode }) {
  const top = useRef<HTMLSpanElement>(null)
  const isScrolled = useScrolledPast(top)
  return (
    <>
      <span ref={top} aria-hidden="true" className="-mb-4 h-px lg:hidden" />
      <div
        data-thing-bar
        className={`sticky -top-3 ${LAYER.head} has-data-phone-cover:z-50 -mx-4 -mt-3 flex min-h-14 items-center gap-1 border-b bg-ground px-4 pt-3 lg:hidden ${isScrolled ? 'border-line' : 'border-transparent'}`}
      >
        <BarBack />
        {children}
      </div>
    </>
  )
}

/** The way back in a page's own bar, which it takes the room of. */
export function BarBack() {
  const back = useWayBack()
  return (
    <span className="flex min-w-0 flex-1">
      {back && <BackLink {...back} className="min-w-0" />}
    </span>
  )
}

/** Half the screen at the most, whatever the page is called. */
function BackLink({ to, label, steps, className }: WayBack & { className: string }) {
  const navigate = useNavigate()
  return (
    <Link
      to={to}
      onClick={(e) => {
        if (!steps || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        // Back in the history, not a new visit: the page is where it was left.
        e.preventDefault()
        navigate(-steps)
      }}
      className={`-ml-1 flex min-h-11 max-w-[50vw] items-center gap-1 text-prose text-task-t ${className}`}
    >
      <BackIcon size={20} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  )
}
