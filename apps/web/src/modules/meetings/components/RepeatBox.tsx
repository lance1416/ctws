import { useState } from 'react'
import { sameJson } from '../../../platform/forms/kept'
import type { InBox } from '../../../platform/forms/ValueBox'
import { label as LABEL } from '../../../platform/ui/formStyles'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { useAccountToday } from '../../../shell/auth'
import type { MeetingForm } from '../hooks/useMeetingForm'
import { BOX_TRIGGER } from './boxTrigger'
import { EndsPicker, endsEarly, RepeatPicker } from './MeetingControls'

type Repeat = Pick<MeetingForm, 'rule' | 'until'>

/** How often it comes round, and the day that ends. */
export function RepeatBox({
  describedBy,
  done,
  startsLocal,
  start,
  says,
  onSet,
}: InBox & {
  startsLocal: string
  start: Repeat
  says: string
  onSet: (next: Repeat) => void
}) {
  const today = useAccountToday()
  const [repeat, setRepeat] = useState(start)
  const day = startsLocal.slice(0, 10)
  return (
    <SetWindow
      title="Repeat"
      trigger={
        <button type="button" aria-describedby={describedBy} className={BOX_TRIGGER}>
          {says}
        </button>
      }
      canSet={!sameJson(repeat, start) && !(repeat.rule && endsEarly(repeat.until, day))}
      onSet={() => onSet(repeat)}
      onClose={() => done(true)}
    >
      <div>
        <span className={LABEL}>Repeats</span>
        <div className="mt-1.5">
          <RepeatPicker
            startsLocal={startsLocal}
            today={today}
            value={repeat.rule}
            onPick={(rule) => setRepeat({ rule, until: rule && repeat.until })}
          />
        </div>
      </div>
      {repeat.rule && (
        <div>
          <label htmlFor="meeting-repeat-until" className={LABEL}>
            Ends
          </label>
          <div className="mt-1.5">
            <EndsPicker
              id="meeting-repeat-until"
              until={repeat.until}
              start={day}
              onChange={(until) => setRepeat({ ...repeat, until })}
            />
          </div>
        </div>
      )}
    </SetWindow>
  )
}
