import { LAYER } from './layers'
import { usePhone } from './phone'

/** Its touch ends in no click, on the page behind either, where the cover is gone by then. */
const takesTouch = (el: HTMLElement | null) =>
  el?.addEventListener('touchend', (e) => e.cancelable && e.preventDefault(), { passive: false })

/**
 * Lies under what is open over a phone's page and takes the press beside it, so that press only
 * closes. Drawn just before the panel. A panel that does not hear a press outside by the pointer
 * closes on `onPress`: a touch on the cover ends in no mouse event.
 */
export function PhoneCover({ onPress }: { onPress?: () => void }) {
  if (!usePhone()) return null
  return (
    <div
      ref={takesTouch}
      aria-hidden="true"
      data-phone-cover
      onPointerDown={onPress}
      className={`pointer-events-auto fixed inset-0 ${LAYER.menu}`}
    />
  )
}
