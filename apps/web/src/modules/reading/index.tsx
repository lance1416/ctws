import type { ProjectId } from '@ctws/contracts'
import { lazyPage } from '../../platform/ui/lazyPage'
import { thingPage, topPage } from '../../shell/layout'
import { ReadingNarrow } from './components/ReadingNarrow'
import { KIND_ICON } from '../../platform/ui/icons'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { FinishedThatDay } from './components/FinishedThatDay'
import type { WorkspaceModule } from '../../shell/contract'
import { openCapture, openCaptureIn } from '../../shell/capture'
import { useRecommendedBy } from './hooks/personThings'
import { useProjectReading } from './hooks/projectThings'
import { quickReading, readingCalendarQuery, readingKeys, readingQuery } from './api'
import { UnfiledLine } from './components/ReadingKind'
import { ReadingNow } from './widgets/ReadingNow'
import { useReadingCapture, useReadingEntries } from './hooks/contributions'
import { ReadingFact } from './components/ReadingFact'
import { describeReadingChange } from './logic/describeChange'
import { READING_ID } from './logic/id'
import { isReadingUrl } from './logic/readingUrl'
import { ReadingCount, ReadingSidebar } from './components/ReadingSidebar'
import { ReadingEdit, ReadingItem } from './pages/ReadingItem'
const ReadingOverview = lazyPage(() =>
  import('./pages/ReadingOverview').then((m) => m.ReadingOverview),
)

const PAGE = topPage('Reading')
/** One of them, under its kind in the breadcrumbs. */
const THING = thingPage('Reading', '/reading')

export const readingModule: WorkspaceModule = {
  id: READING_ID,
  label: 'Reading',
  kind: {
    label: 'Reading',
    to: `/${READING_ID}`,
    Status: UnfiledLine,
    List: ReadingSidebar,
    Count: ReadingCount,
    chord: 'reading',
    order: 40,
  },
  routes: [
    { index: true, element: <ReadingOverview />, handle: PAGE },
    // One item's page, and its form.
    { path: ':id', element: <ReadingItem />, handle: THING },
    { path: ':id/edit', element: <ReadingEdit />, handle: { ...PAGE, title: 'Edit item' } },
  ],
  capture: { kind: 'reading', useTarget: useReadingCapture, accepts: isReadingUrl },
  creates: [
    {
      kind: 'reading',
      key: 'r',
      label: 'Reading',
      // The capture box, as "Add reading" opens it; but made from a person's page it is what they
      // recommended, which the line on the reading page says.
      open: (about) => {
        if (about?.type === 'person') return false
        if (about?.type === 'project') openCaptureIn(about.id as ProjectId, 'reading')
        else openCapture('reading')
        return true
      },
      to: (about) =>
        about?.type === 'person'
          ? `/${READING_ID}?${new URLSearchParams({ recommendedBy: about.id, by: about.title })}`
          : `/${READING_ID}`,
      startWith: (name) => openCapture('reading', name),
      quick: quickReading,
    },
  ],
  chords: [
    {
      id: 'reading',
      key: 'r',
      label: 'Reading',
      resolve: () => `/${READING_ID}`,
      order: 50,
    },
  ],
  calendar: {
    label: 'Reading',
    useEntries: useReadingEntries,
    prefetch: (qc, range) => void qc.prefetchQuery(readingCalendarQuery(range)),
    show: (e) => ({ to: `/${READING_ID}/${e.id}`, label: 'to read' }),
  },
  weekCounts: [
    {
      key: 'readingFinished',
      label: 'Reading finished',
      icon: KIND_ICON.reading,
      order: 50,
      day: { tone: KIND_TEXT.reading, List: FinishedThatDay },
    },
  ],
  widgets: [{ place: 'reading', Component: ReadingNow }],
  // A project's page lists its reading.
  project: {
    Things: {
      kind: 'reading',
      useThings: useProjectReading,
      prefetch: (qc) => void qc.prefetchQuery(readingQuery()),
    },
  },
  person: {
    Things: {
      kind: 'reading',
      useThings: useRecommendedBy,
      prefetch: (qc) => void qc.prefetchQuery(readingQuery()),
    },
  },
  relations: [
    {
      type: 'reading',
      kind: 'Reading',
      plural: 'Reading',
      to: (id) => `/${READING_ID}/${id}`,
      Fact: ReadingFact,
      describeChange: describeReadingChange,
      Narrow: ReadingNarrow,
      edit: (id) => `/${READING_ID}/${id}/edit`,
    },
  ],
  // An item names its project.
  reads: [{ queryKey: readingKeys.all, of: ['reading', 'project'] }],
}
