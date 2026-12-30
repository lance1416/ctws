import { useEffect, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { onGoing } from '../http/leaving'
import { useUndo } from '../ui/undo'
import {
  dismissFailedForms,
  drawAgain,
  drawnAgain,
  failedForms,
  leaveForms,
  subscribeToForms,
} from './saves'

/**
 * The forms that could not be saved once their page was left, said at the foot of every page until
 * closed. Open goes back to the last of them, with its words; a dialog is drawn again here. What is
 * still on its way as the page goes is sent from here.
 */
export function FailedForms() {
  const say = useUndo()
  const navigate = useNavigate()
  const failed = useSyncExternalStore(subscribeToForms, failedForms)
  useEffect(() => onGoing(leaveForms), [])
  const draw = useSyncExternalStore(subscribeToForms, drawnAgain)
  useEffect(() => {
    const [last] = failed
    say.stand(
      'forms',
      last
        ? {
            said:
              last.why ??
              (failed.length === 1
                ? `Couldn’t save ${last.name}`
                : `Couldn’t save ${failed.length} forms`),
            action: {
              label: 'Open',
              onPress: () => {
                if ('open' in last.back) last.back.open()
                else if ('draw' in last.back) drawAgain(last.back.draw)
                else void navigate(last.back.to, { state: last.back.state })
              },
            },
            close: dismissFailedForms,
          }
        : null,
    )
  }, [say, navigate, failed])
  useEffect(() => () => say.stand('forms', null), [say])
  return draw?.(() => drawAgain(null)) ?? null
}
