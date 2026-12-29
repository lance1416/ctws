import { lazyPage } from '../../platform/ui/lazyPage'
import { thingPage, topPage } from '../../shell/layout'
import { MessageNarrow } from './components/MessageNarrow'
import { ReceivedIcon, SentIcon } from '../../platform/ui/icons'
import { KIND_TEXT } from '../../platform/ui/kinds'
import type { WorkspaceModule } from '../../shell/contract'
import { ReceivedThatDay, SentThatDay } from './components/DayMessages'
import { THREAD_KEYS } from './logic/keys'
import { awaitingQuery, communicationKeys, followUpsQuery } from './api'
import { ThreadCount, ThreadMoreCount } from './components/CommunicationFacts'
import { CommunicationSidebar } from './components/CommunicationSidebar'
import { FollowUpsPhone, FollowUpsToday } from './components/FollowUpsToday'
import { MessageFact, MessageMark } from './components/MessageFacts'
import { NewMessage } from './components/NewMessage'
import { PersonThreads } from './components/PersonThreads'
import { useFollowUpEntries } from './hooks/followUpEntries'
import { useProjectAwaiting } from './hooks/projectThings'
import { COMMUNICATION_ID } from './logic/id'
import { AwaitingReply } from './widgets/AwaitingReply'
import { followUpLists } from './components/FollowUpsToday'
const MessageAt = lazyPage(() => import('./pages/MessageAt').then((m) => m.MessageAt))
const Thread = lazyPage(() => import('./pages/Thread').then((m) => m.Thread))
const CommunicationOverview = lazyPage(() =>
  import('./pages/CommunicationOverview').then((m) => m.CommunicationOverview),
)

const PAGE = topPage('Communication')
/** One of them, under its kind in the breadcrumbs. */
const THING = thingPage('Communication', '/communication')

/**
 * Communication: logging an exchange from any page, the list of every thread
 * and who has not replied, each exchange's page, and Today's Follow up.
 */
export const communicationModule: WorkspaceModule = {
  id: COMMUNICATION_ID,
  label: 'Communication',
  kind: {
    label: 'Communication',
    to: `/${COMMUNICATION_ID}`,
    Count: ThreadCount,
    MoreCount: ThreadMoreCount,
    List: CommunicationSidebar,
    chord: 'communication',
    // After Meetings, before Reading, as on the bar.
    order: 35,
  },
  routes: [
    { index: true, element: <CommunicationOverview />, handle: PAGE },
    { path: 'threads/:id', element: <Thread />, handle: THING },
    { path: ':id', element: <MessageAt />, handle: THING },
  ],
  // The kind's name; its button says the act: Log a message.
  keys: [THREAD_KEYS],
  creates: [{ kind: 'communication', key: 'x', label: 'Communication', Dialog: NewMessage }],
  chords: [
    {
      id: 'communication',
      key: 'x',
      label: 'Communication',
      resolve: () => `/${COMMUNICATION_ID}`,
      order: 45,
    },
  ],
  weekCounts: [
    {
      key: 'messagesSent',
      label: 'Messages sent',
      icon: SentIcon,
      order: 30,
      day: { tone: KIND_TEXT.communication, List: SentThatDay },
    },
    {
      key: 'messagesReceived',
      label: 'Messages received',
      icon: ReceivedIcon,
      order: 40,
      day: { tone: KIND_TEXT.communication, List: ReceivedThatDay },
    },
  ],
  today: [
    {
      id: 'follow-up',
      title: 'Follow up',
      order: 10,
      Block: FollowUpsToday,
      Phone: FollowUpsPhone,
      prefetch: (qc) => void qc.prefetchQuery(followUpsQuery()),
      key: () => followUpsQuery().queryKey,
    },
  ],
  widgets: [{ place: 'awaiting', Component: AwaitingReply }],
  // The day each is to be chased; the workbench's week shows them too.
  calendar: {
    label: 'Follow-ups',
    useEntries: useFollowUpEntries,
    prefetch: (qc, range) => void qc.prefetchQuery(followUpsQuery(range.to)),
    show: (e) => ({
      to: `/${COMMUNICATION_ID}/${e.id}`,
      label: (e.step ?? 'Follow up').toLocaleLowerCase(),
    }),
  },
  // A project's page lists who is waiting for a reply in it.
  project: {
    Things: {
      kind: 'communication',
      useThings: useProjectAwaiting,
      prefetch: (qc) => void qc.prefetchQuery(awaitingQuery()),
    },
  },
  person: { Block: PersonThreads },
  lists: followUpLists,
  relations: [
    {
      type: 'communication',
      kind: 'Communication',
      plural: 'Communication',
      to: (id) => `/${COMMUNICATION_ID}/${id}`,
      Mark: MessageMark,
      Fact: MessageFact,
      Narrow: MessageNarrow,
      // Edited in place on its page: Edit takes it there with the editor open.
      edit: (id) => `/${COMMUNICATION_ID}/${id}?edit=1`,
    },
  ],
  // Who it was with, and what they are called, and where it is filed.
  reads: [
    {
      queryKey: communicationKeys.all,
      of: ['communication', 'person', 'organisation', 'project', 'task'],
    },
  ],
}
