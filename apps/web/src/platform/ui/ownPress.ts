import type { PointerEvent } from 'react'

/**
 * Whether a press is on the element or in it. React tells a parent also of one in what it opened
 * elsewhere on the page: a menu, or the cover under it.
 */
export const isOwnPress = (e: PointerEvent) => e.currentTarget.contains(e.target as Node)
