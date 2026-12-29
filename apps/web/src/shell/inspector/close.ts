import { INSPECT, useInspector } from '../layout/inspectorAddress'

/** Closing the inspector, for a narrow page with a close of its own (a task's). */
export const useCloseInspector = () => useInspector().close

/**
 * Closes it if it is open, and says whether it was: by the address, which a press just before may
 * have changed with the page not drawn again yet.
 */
export function useCloseIfOpen(): () => boolean {
  const { close } = useInspector()
  return () => {
    const isOpen = new URLSearchParams(window.location.search).has(INSPECT)
    if (isOpen) close()
    return isOpen
  }
}
