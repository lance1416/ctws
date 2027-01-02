import { useAccessEndedWhy } from '../http/access'
import { useOnline } from '../http/online'
import { BUTTON } from './buttonStyles'
import { OfflineIcon, OpenLinkIcon } from './icons'

/**
 * Signed out in front of the server: that nothing can be saved, and where to sign in. In a tab of
 * its own, so that this page and the words in it stay. Offline says more, and takes its place. On a
 * phone a form's bar lies over the line: the form has it as a box.
 */
export function AccessEnded({ isBox = false }: { isBox?: boolean }) {
  const why = useAccessEndedWhy()
  const online = useOnline()
  if (!why || !online) return null
  return (
    <div
      data-access-ended
      className={`flex shrink-0 gap-2 text-ui text-warn-t ${
        isBox
          ? 'scroll-mt-20 flex-col items-start rounded-control bg-warn-bg p-3 max-lg:items-stretch'
          : 'items-center justify-center gap-x-3 border-b border-line bg-ground bg-linear-to-r from-warn-bg to-warn-bg px-4 py-1.5 max-lg:flex-col max-lg:items-stretch max-lg:border-b-0 max-lg:py-3 max-lg:in-[:root:has([data-phone-form-bar])]:hidden'
      }`}
    >
      <p role="alert" className="flex min-w-0 items-start gap-2">
        <OfflineIcon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{why}</span>
      </p>
      <a
        href="/"
        target="_blank"
        rel="noopener"
        className={`${BUTTON.secondary} bg-panel whitespace-nowrap max-lg:justify-center`}
      >
        Sign in
        <OpenLinkIcon size={14} aria-hidden="true" />
        <span className="sr-only">, opens a new tab</span>
      </a>
    </div>
  )
}
