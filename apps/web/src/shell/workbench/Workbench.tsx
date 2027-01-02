import { clockTime } from '@ctws/core/clock'
import { useRef, type ReactNode } from 'react'
import { space } from '../../platform/http/space'
import { longDay, ymd } from '../../platform/time/dates'
import { useNow } from '../../platform/time/useNow'
import { useColumns } from '../../platform/ui/columns'
import { useTimeZone } from '../auth'
import { MovedPrompt } from '../account'
import { useRegistry } from '../registry'
import { arrangement, type Place } from './arrangement'
import { FixedPlaces } from './fit'
import { PinnedLinks } from './PinnedLinks'
import { NextSevenDays } from './NextSevenDays'
import { StartHere } from './StartHere'

/**
 * Where the day starts: a fixed arrangement of widgets, each doing one thing. The arrangement
 * cannot be edited, and no widget scrolls. A place takes its size from the grid alone, never from
 * what it holds: a widget counts the rows that fit, and would keep a height it had once grown to.
 */
export function Workbench() {
  const zone = useTimeZone()
  const now = useNow()
  const page = useRef<HTMLDivElement>(null)
  const columns = useColumns(page)
  const { grid, places } = arrangement(columns, space.team !== null)
  const widgets = useRegistry().widgets
  const own: Record<Exclude<Place, keyof typeof widgets>, ReactNode> = {
    pinnedLinks: <PinnedLinks tall={columns >= 6 && !space.team} />,
    week: <NextSevenDays />,
  }

  return (
    <div ref={page} className="flex min-h-full w-full flex-1 flex-col gap-4">
      <div className="flex items-baseline gap-4">
        <h1 tabIndex={-1} className="text-title text-ink focus:outline-none">
          {longDay(ymd(now, zone))}
        </h1>
        {/* The clock as Today's head has it. */}
        <span className="font-mono text-ui text-muted tabular-nums">{clockTime(now, zone)}</span>
      </div>
      {/* What was moved is the private workspace's. */}
      {!space.team && <MovedPrompt />}
      <StartHere />
      <FixedPlaces.Provider value={columns > 1}>
        <div data-workbench-columns={columns} className="grid flex-1 gap-3" style={grid}>
          {places.map(({ place, style, asTall }) => {
            const module = widgets[place as keyof typeof widgets]
            const body = module ? <module.Component /> : own[place as keyof typeof own]
            if (!body) return null
            return (
              <div
                key={place}
                data-place={place}
                style={style}
                className={`flex min-h-0 min-w-0 flex-col *:min-h-0 *:flex-1 ${columns > 1 && !asTall ? '[contain:size]' : ''}`}
              >
                {body}
              </div>
            )
          })}
        </div>
      </FixedPlaces.Provider>
    </div>
  )
}
