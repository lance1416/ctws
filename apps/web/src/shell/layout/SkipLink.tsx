import { BUTTON } from '../../platform/ui/buttonStyles'
import { LAYER } from '../../platform/ui/layers'
import { focusPageName } from './pageName'

/**
 * The first Tab stop: past the bars and the sidebar, to the page's name. Seen only with the focus on
 * it.
 */
export function SkipLink() {
  return (
    <a
      href="#content"
      onClick={(e) => {
        // The address stays the page's own.
        e.preventDefault()
        focusPageName()
      }}
      className={`sr-only rounded-control bg-float focus:not-sr-only focus:fixed focus:top-2 focus:left-2 ${LAYER.menu} focus:shadow-float`}
    >
      <span className={BUTTON.secondary}>Skip to content</span>
    </a>
  )
}
