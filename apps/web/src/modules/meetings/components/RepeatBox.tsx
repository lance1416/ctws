import { useState } from 'react'
import { sameJson } from '../../../platform/forms/kept'
import type { InBox } from '../../../platform/forms/ValueBox'
import { ValueWindow } from '../../../platform/forms/ValueWindow'
import { shortDay } from '../../../platform/time/dates'
import { label as LABEL } from '../../../platform/ui/formStyles'
import { useAccountToday } from '../../../shell/auth'
import type { MeetingForm } from '../hooks/useMeetingForm'
import { EndsPicker, endsEarly, RepeatPicker } from './MeetingControls'

type Repeat = Pick<MeetingForm, 'rule' | 'until'>

/** How often it comes round, and the day that ends. */
export function RepeatBox({
  box,
  startsLocal,
  start,
  goesOn,
  onSet,
}: {
  box: InBox
  startsLocal: string
  start: Repeat
  /** This is an earlier part of a series: the day a later part takes over, and that one's end. */
  goesOn?: { from: string; ends: string | null } | undefined
  onSet: (next: Repeat) => void
}) {
  const today = useAccountToday()
  const [repeat, setRepeat] = useState(start)
  const day = startsLocal.slice(0, 10)
  return (
    <ValueWindow
      title="Repeat"
      box={box}
      canSet={!sameJson(repeat, start) && !(repeat.rule && endsEarly(repeat.until, day))}
      onSet={() => onSet(repeat)}
      onClose={() => box.done(true)}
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
          {goesOn ? (
            <>
              <span className={LABEL}>Ends</span>
              <p className="mt-1.5 text-ui text-ink">
                {goesOn.ends ? shortDay(goesOn.ends, today) : 'Never'}
              </p>
              <p className="text-meta text-muted">
                To change the end, open a meeting from {shortDay(goesOn.from, today)} on.
              </p>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      )}
    </ValueWindow>
  )
}
