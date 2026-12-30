import { useSyncExternalStore } from 'react'
import { useShortcutsEnabled } from './enabled'
import { isTypingTarget } from './keys'

function onFocusChange(changed: () => void) {
  document.addEventListener('focusin', changed)
  document.addEventListener('focusout', changed)
  return () => {
    document.removeEventListener('focusin', changed)
    document.removeEventListener('focusout', changed)
  }
}

/** Whether a single key would act now: not while the user types, nor with those keys turned off. */
export function useSingleKeysAct(): boolean {
  const typing = useSyncExternalStore(onFocusChange, () => isTypingTarget(document.activeElement))
  return useShortcutsEnabled() && !typing
}
