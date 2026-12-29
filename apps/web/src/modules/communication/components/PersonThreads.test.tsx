import {
  communicationThreadId,
  idFrom,
  personId,
  type ThreadRow,
  type ThreadsResponse,
} from '@ctws/contracts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { registry } from '../../../app/registry'
import { RegistryProvider } from '../../../shell/registry'
import { personThreadsQuery, PersonThreads } from './PersonThreads'

const lena = idFrom(personId, '0190a000-0000-7000-8000-000000000001')

const row = (n: number): ThreadRow => ({
  id: idFrom(communicationThreadId, `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`),
  title: `Thread ${n}`,
  customTitle: null,
  titleChannel: 'email',
  lastMessageId: `0190a000-0000-7000-9000-${String(n).padStart(12, '0')}` as never,
  lastAt: '2026-10-20T10:00:00.000Z',
  direction: 'sent',
  channel: 'email',
  projectId: null,
  projectName: null,
  otherParty: { party: null, more: 0, moreCc: 0 },
  messageCount: 1,
  awaiting: null,
  yourTurn: false,
  partyRole: { role: 'to', bccOnly: false },
})

function render(answer: ThreadsResponse) {
  const client = new QueryClient()
  client.setQueryData(personThreadsQuery(lena, false).queryKey, answer)
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RegistryProvider value={registry}>
        <MemoryRouter>
          <PersonThreads personId={lena} name="Lena Fischer" />
        </MemoryRouter>
      </RegistryProvider>
    </QueryClientProvider>,
  )
}

const REST = { all: 3000, counts: { awaiting: 0 }, months: [] }

describe("a person's threads", () => {
  it('shows the first page only, with All N for the rest', () => {
    const html = render({
      threads: Array.from({ length: 10 }, (_, i) => row(i + 1)),
      total: 3000,
      ...REST,
      page: { nextCursor: 'next' } as never,
    })
    expect(html).toContain('Thread 10')
    expect(html).toContain('All 3000')
  })

  it('has no All when the first page is all there is', () => {
    const html = render({
      threads: [row(1)],
      total: 1,
      ...REST,
      page: { nextCursor: null } as never,
    })
    expect(html).toContain('Thread 1')
    expect(html).not.toContain('All 1')
  })
})
