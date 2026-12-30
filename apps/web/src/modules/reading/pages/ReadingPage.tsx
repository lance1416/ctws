import { readingId, type ReadingItemResponse } from '@ctws/contracts'
import { useNavigate } from 'react-router-dom'
import { KIND_ICON, WebAddressIcon, OpenLinkIcon } from '../../../platform/ui/icons'
import { InOrder } from '../../../platform/ui/InOrder'
import { PickOne } from '../../../platform/ui/inline'
import { NotSaved } from '../../../platform/ui/NotSaved'
import { Connections, prefetchConnections } from '../../../shell/connections'
import { useIsInPanel } from '../../../shell/inspector'
import type { PrefetchAt } from '../../../shell/layout'
import { ReminderChip } from '../../../shell/reminders'
import { inWords, Saving, ThingHead, Values } from '../../../shell/thing'
import { prefetchTimeline, Timeline } from '../../../shell/timeline'
import { readingQuery } from '../api'
import { ReadingMore } from '../components/ReadingMore'
import { useReadingStatus, useReadingTitle, useReadingValues } from '../hooks/useReadingValues'
import { byline, READING_STATUS_LABEL, readingLabel, safeLink, STATUS_CHOICES } from '../logic/item'

/** What an item's page reads, started as soon as the session is known, all at once. */
export function prefetchReading({ qc, params }: PrefetchAt): void {
  const parsed = readingId.safeParse(params.id)
  if (!parsed.success) return
  const of = { type: 'reading' as const, id: parsed.data }
  void qc.prefetchQuery(readingQuery())
  prefetchConnections(qc, of)
  prefetchTimeline(qc, of)
}

/**
 * One item's page: what it is, each value changed where it is read; everything connected to it; and
 * what happened to it.
 */
export function ReadingPage({ item }: { item: ReadingItemResponse }) {
  const panel = useIsInPanel()
  const thing = { type: 'reading' as const, id: item.id, title: readingLabel(item) }
  const values = <Values of={thing.title} fields={useReadingValues(item)} />
  // The page's own words for itself, until it has a title typed here.
  const summary = item.fetchedSummary && !item.title && (
    <section
      aria-label="From the page"
      className={`flex flex-col gap-1.5 p-4 ${panel ? 'border-t border-line' : 'rounded-container border border-line bg-panel'}`}
    >
      <h2 className="text-ui font-medium text-ink">From the page</h2>
      <p className="text-ui wrap-anywhere text-muted">{item.fetchedSummary}</p>
    </section>
  )
  const connections = <Connections of={thing} />
  const timeline = <Timeline of={thing} />
  if (panel)
    return (
      <InOrder className="flex flex-col">
        <ReadingHead item={item} />
        {values}
        {summary}
        {connections}
        <div className="border-t border-line p-4">{timeline}</div>
      </InOrder>
    )
  return (
    <InOrder className="@container/reading flex flex-col gap-4">
      <ReadingHead item={item} />
      {/* By the page's own width: a form open beside it leaves room for one column. */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[640px]/reading:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/reading:grid-cols-[20rem_minmax(0,1fr)]">
        <InOrder className="flex min-w-0 flex-col gap-4">
          {values}
          {summary}
        </InOrder>
        <InOrder className="flex min-w-0 flex-col gap-5">
          {connections}
          {timeline}
        </InOrder>
      </div>
    </InOrder>
  )
}

function ReadingHead({ item }: { item: ReadingItemResponse }) {
  const navigate = useNavigate()
  const panel = useIsInPanel()
  const { name } = useReadingTitle(item)
  const status = useReadingStatus(item)
  const link = safeLink(item.url)
  const notSaved = inWords(status, (s) => READING_STATUS_LABEL[s])
  const Icon = item.kind === 'book' ? KIND_ICON.reading : WebAddressIcon
  return (
    <ThingHead
      mark={
        <span
          aria-hidden="true"
          className={`inline-grid place-items-center rounded-container bg-reading-bg text-reading ${panel ? 'size-10' : 'size-14'}`}
        >
          <Icon size={panel ? 20 : 24} />
        </span>
      }
      smallMark={
        <span className="inline-grid size-6 shrink-0 place-items-center rounded-small bg-reading-bg text-reading">
          <Icon size={14} />
        </span>
      }
      state={
        <span className="inline-flex h-5.5 shrink-0 items-center rounded-control bg-reading-bg px-2 text-meta font-medium text-reading-t">
          {READING_STATUS_LABEL[status.shown]}
        </span>
      }
      name={name}
      needsName={item.kind === 'book' ? 'A book needs a title.' : 'Give the link a title.'}
      main={
        link ? { label: 'Open website', short: 'Open', icon: OpenLinkIcon, href: link } : undefined
      }
      menu={<ReadingMore item={item} onDeleted={() => navigate('/reading')} />}
    >
      {byline(item) && (
        <span className="mr-1.5 min-w-0 text-ui wrap-anywhere text-muted">{byline(item)}</span>
      )}
      <span className="inline-flex h-7 items-center rounded-control bg-reading-bg px-1.5 text-reading-t">
        <PickOne
          label="Status"
          value={status.shown}
          choices={STATUS_CHOICES}
          // Not disabled while it saves: the menu hands focus back to it as it closes.
          onPick={(to) => status.save(to)}
        />
      </span>
      <Saving shown={status.saving} />
      <ReminderChip thing={{ type: 'reading', id: item.id, title: readingLabel(item) }} />
      {notSaved && (
        <div className="basis-full">
          <NotSaved label="Status" {...notSaved} />
        </div>
      )}
    </ThingHead>
  )
}
