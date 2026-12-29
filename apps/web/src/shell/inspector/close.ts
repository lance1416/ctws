import { useInspector } from '../layout/inspectorAddress'

/** Closing the inspector, for a narrow page with a close of its own (a task's). */
export const useCloseInspector = () => useInspector().close

/** The same while it is open, and null while it is not. */
export function useCloseIfOpen(): (() => void) | null {
  const { open, close } = useInspector()
  return open && close
}
