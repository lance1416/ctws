import { useState } from 'react'
import { sameJson } from '../../../platform/forms/kept'
import type { InBox } from '../../../platform/forms/ValueBox'
import { boxed, label as LABEL } from '../../../platform/ui/formStyles'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { TimeField } from '../../../shell/dates'
import { BOX_TRIGGER } from './boxTrigger'
import { LengthPicker, ZonePicker } from './MeetingControls'

type MeetingTime = { clock: string; timeZone: string; durationMinutes: number }

/** When it starts on the meeting's own clock, how long it is, and whose clock that is. */
export function TimeBox({
  describedBy,
  done,
  start,
  onSet,
}: InBox & { start: MeetingTime; onSet: (next: MeetingTime) => void }) {
  const [time, setTime] = useState(start)
  const set = (part: Partial<MeetingTime>) => setTime((was) => ({ ...was, ...part }))
  return (
    <SetWindow
      title="Time"
      trigger={
        <button type="button" aria-describedby={describedBy} className={BOX_TRIGGER}>
          {start.clock}
        </button>
      }
      canSet={time.clock !== '' && !sameJson(time, start)}
      onSet={() => onSet(time)}
      onClose={() => done(true)}
    >
      <div className="flex flex-wrap gap-3">
        <div>
          <span className={LABEL}>Starts</span>
          <TimeField
            label="Start time"
            value={time.clock}
            onChange={(clock) => set({ clock })}
            className={`${boxed} mt-1.5 w-28`}
          />
        </div>
        <div>
          <span className={LABEL}>Length</span>
          <div className="mt-1.5">
            <LengthPicker
              value={time.durationMinutes}
              onPick={(durationMinutes) => set({ durationMinutes })}
            />
          </div>
        </div>
      </div>
      <div>
        <span className={LABEL}>Time zone</span>
        <div className="mt-1.5">
          <ZonePicker value={time.timeZone} onPick={(timeZone) => set({ timeZone })} />
        </div>
      </div>
    </SetWindow>
  )
}
