import {
  CHANNELS,
  spoken,
  turnFits,
  type Channel,
  type CommunicationResponse,
} from '@ctws/contracts'
import { turnDay } from '@ctws/core'
import { useState, type ReactNode, type RefObject } from 'react'
import { fromDayTimeInput, toDayTimeInput, weekdayDay } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { field } from '../../../platform/ui/formStyles'
import { NotSaved } from '../../../platform/ui/NotSaved'
import { Segmented } from '../../../platform/ui/Segmented'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { useAccountToday } from '../../../shell/auth'
import { DayField, DayPickButton, TimeField } from '../../../shell/dates'
import { ProjectPicker } from '../../../shell/projects'
import { NOT_AN_ADDRESS, typedUrl } from '../../../shell/webLinks'
import { inWords, Saving, textOrNone } from '../../../shell/thing'
import { CHANNEL_NAME } from '../logic/filters'
import { owes, turnWords, type Owed } from '../../../shell/turns'
import { TurnSwitch } from './TurnSwitch'
import type { MessageValues, Next } from './useMessageValues'

export type Box = 'subject' | 'channel' | 'project' | 'next' | 'when' | 'link'

/** What of a message's values is not saved, and the window of the one asked for. */
export function MessageBoxes({
  m,
  values,
  asked,
  onClose,
  under,
}: {
  m: CommunicationResponse
  values: MessageValues
  asked: Box | null
  /** What the date's window and the next's open under, right edges in line: where each is asked. */
  under: { when: RefObject<HTMLElement | null>; next: RefObject<HTMLElement | null> }
  onClose: () => void
}) {
  const today = useAccountToday()
  const { subject, channel, project, when, links, next, zone } = values
  const at = (v: string) => toDayTimeInput(v, zone).replace('T', ' ')
  const all = [
    ['Subject', subject.saving, inWords(subject, (v) => v ?? 'none')],
    ['Channel', channel.saving, inWords(channel, (v) => CHANNEL_NAME[v.channel])],
    ['Project', project.saving, inWords(project, () => 'another project')],
    ['Date', when.saving, inWords(when, at)],
    ['Web links', links.saving, inWords(links, (v) => v.join(', ') || 'none')],
    [
      'Next',
      next.saving,
      inWords(next, (v) => (v.followUpOn ? weekdayDay(v.followUpOn, today) : 'nothing')),
    ],
  ] as const
  return (
    <>
      {all.map(([label, saving, notSaved]) => (
        <div key={label} className="contents">
          <Saving shown={saving} />
          {notSaved && (
            <div className="mt-1 pl-9.5 max-lg:pl-0">
              <NotSaved id={`not-saved-${label}-${m.id}`} label={label} {...notSaved} />
            </div>
          )}
        </div>
      ))}
      {asked === 'subject' && (
        <TextWindow
          title="Subject"
          start={subject.start ?? ''}
          onSet={(v) => subject.save(textOrNone(v))}
          onClose={onClose}
        />
      )}
      {asked === 'link' && (
        <TextWindow
          title="Add a web link"
          label="Web link"
          start=""
          check={(v) => {
            const url = typedUrl(v)
            if (!url) return v.trim() === '' ? null : NOT_AN_ADDRESS
            return links.shown.includes(url) ? 'Already in Web links.' : null
          }}
          onSet={(v) => {
            const url = typedUrl(v)
            if (url) links.save([...links.shown, url])
          }}
          onClose={onClose}
        />
      )}
      {asked === 'channel' && (
        <ChannelWindow
          start={channel.start.channel}
          onSet={(to) => channel.save({ ...channel.start, channel: to })}
          onClose={onClose}
        />
      )}
      {asked === 'project' && (
        <Choice title="Project" start={project.start} onSet={project.save} onClose={onClose}>
          {(value, set) => <ProjectPicker value={value} onPick={set} none="No project" />}
        </Choice>
      )}
      {asked === 'when' && (
        <Choice
          title="Date and time"
          under={under.when}
          start={toDayTimeInput(when.start, zone)}
          onSet={(v) => {
            // Left as it was, its seconds are kept.
            const to = fromDayTimeInput(v, zone)
            if (to && v !== toDayTimeInput(when.start, zone)) when.save(to)
          }}
          onClose={onClose}
        >
          {(value, set) => (
            <span className="flex items-center gap-1.5">
              <DayField
                label="When, day"
                toward="past"
                value={value.slice(0, 10)}
                today={today}
                clearable={false}
                className="min-w-0 flex-1"
                onChange={(day) => day && set(`${day}T${value.slice(11, 16)}`)}
              />
              {/* The box's own look is as wide as it may be. */}
              <span className="flex w-24 shrink-0">
                <TimeField
                  label="When, time"
                  value={value.slice(11, 16)}
                  onChange={(time) => time && set(`${value.slice(0, 10)}T${time}`)}
                  className={field}
                />
              </span>
            </span>
          )}
        </Choice>
      )}
      {asked === 'next' && (
        <NextWindow m={m} next={next} zone={zone} under={under.next} onClose={onClose} />
      )}
    </>
  )
}

/** One value in a window: kept until Set. */
function Choice<V>({
  title,
  under,
  start,
  canSet = () => true,
  onSet,
  onClose,
  children,
}: {
  title: string
  under?: RefObject<HTMLElement | null>
  start: V
  canSet?: (value: V) => boolean
  onSet: (value: V) => void
  onClose: () => void
  children: (value: V, set: (next: V) => void) => ReactNode
}) {
  const [value, setValue] = useState(start)
  return (
    <SetWindow
      title={title}
      // Under the message's head, not under a button.
      trigger={<span aria-hidden="true" className="block h-0" />}
      {...(under && { under, side: 'right' as const })}
      canSet={canSet(value)}
      onSet={() => onSet(value)}
      onClose={onClose}
    >
      {children(value, setValue)}
    </SetWindow>
  )
}

function TextWindow({
  title,
  label = title,
  start,
  check = () => null,
  onSet,
  onClose,
}: {
  title: string
  label?: string
  start: string
  check?: (value: string) => string | null
  onSet: (value: string) => void
  onClose: () => void
}) {
  return (
    <Choice
      title={title}
      start={start}
      canSet={(v) => check(v) === null}
      onSet={onSet}
      onClose={onClose}
    >
      {(value, set) => (
        <>
          <input
            aria-label={label}
            value={value}
            onChange={(e) => set(e.target.value)}
            className={`${field} w-full`}
          />
          {check(value) && (
            <p role="alert" className="text-meta text-stop-t">
              {check(value)}
            </p>
          )}
        </>
      )}
    </Choice>
  )
}

function ChannelWindow({
  start,
  onSet,
  onClose,
}: {
  start: Channel
  onSet: (next: Channel) => void
  onClose: () => void
}) {
  return (
    <Choice title="Channel" start={start} onSet={onSet} onClose={onClose}>
      {(value, set) => (
        <span className="self-start">
          <Segmented
            label="Channel"
            picks
            current={value}
            onPick={(id) => set(id as Channel)}
            segments={CHANNELS.filter((c) => c !== 'other' || start === 'other').map((c) => ({
              id: c,
              label: CHANNEL_NAME[c],
            }))}
          />
        </span>
      )}
    </Choice>
  )
}

/** The same switches and day as "Next" in the form that logs a message. */
function NextWindow({
  m,
  next,
  zone,
  under,
  onClose,
}: {
  m: CommunicationResponse
  next: MessageValues['next']
  zone: string
  under: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const today = useAccountToday()
  const now = useNow()
  const turns: Owed[] = spoken(m.channel)
    ? ['me', 'them']
    : [m.direction === 'sent' ? 'them' : 'me']
  const start: Next = turnFits(next.start.turn, m) ? next.start : { turn: null, followUpOn: null }
  return (
    <Choice title="What is next" under={under} start={start} onSet={next.save} onClose={onClose}>
      {(value, set) => (
        <ul className="flex flex-col gap-3">
          {turns.map((which) => {
            const { name, day } = turnWords(which, m.channel)
            const on = value.turn === which
            return (
              <li key={which} className="flex items-start gap-3">
                <TurnSwitch
                  name={name}
                  checked={on}
                  onChange={(checked) =>
                    set(
                      checked
                        ? {
                            turn: which,
                            followUpOn:
                              which === m.turn
                                ? m.followUpOn
                                : turnDay(which, m.channel, now, zone),
                          }
                        : {
                            // One received is mine to answer unless it is said that it is not.
                            turn: owes(m.turn) && m.direction === 'received' ? 'nobody' : null,
                            followUpOn: null,
                          },
                    )
                  }
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-ui text-ink">{name}</span>
                  {on && value.followUpOn && (
                    <span className="flex items-center gap-2 text-meta text-muted">
                      {day} {weekdayDay(value.followUpOn, today)}
                      <DayPickButton
                        label={day}
                        text="Change"
                        today={today}
                        from={today}
                        onPick={(followUpOn) => set({ turn: which, followUpOn })}
                      />
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Choice>
  )
}
