import { resourceLook } from '@ctws/core'
import { WEB_LINK_ICON } from '../../platform/ui/icons'

/** A web link's service, told from its address alone; grey whatever the service. */
export function WebLinkIcon({ url, size = 14 }: { url: string; size?: 14 | 16 }) {
  const Icon = WEB_LINK_ICON[resourceLook(url).service]
  return <Icon size={size} aria-hidden="true" className="shrink-0 text-muted" />
}
