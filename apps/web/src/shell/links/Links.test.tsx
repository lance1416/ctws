import { idFrom, relationId, type RelationsResponse } from '@ctws/contracts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { registry } from '../../app/registry'
import { RegistryProvider } from '../registry'
import { linksQuery } from './api'
import { ConnectedChips } from './Links'

/**
 * The panel turns a type and id from the server into a link only through the registry, so these
 * fail if a module stops declaring where its things live.
 */

const groups: RelationsResponse['groups'] = [
  {
    type: 'meeting',
    items: [
      {
        type: 'meeting',
        id: 'm1',
        title: 'Second interview',
        startsAt: '2026-10-21T01:00:00.000Z',
        timeZone: 'America/Toronto',
        relationId: idFrom(relationId, '0190a7c2-6f00-7000-8000-00000000000a'),
        origin: 'mention',
        note: null,
        excerpt: 'Prep for the second interview with Mira.',
        outgoing: false,
        createdAt: '2026-10-18T10:24:00.000Z',
      },
    ],
  },
  {
    type: 'project',
    items: [
      {
        type: 'project',
        id: 'p1',
        title: 'Job hunt',
        relationId: idFrom(relationId, '0190a7c2-6f00-7000-8000-00000000000b'),
        origin: 'manual',
        note: null,
        excerpt: null,
        outgoing: true,
        createdAt: '2026-10-18T10:24:00.000Z',
      },
    ],
  },
]

function render(of: { type: 'person'; id: string }, data?: RelationsResponse['groups']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (data) client.setQueryData(linksQuery(of).queryKey, data)
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RegistryProvider value={registry}>
        <MemoryRouter>
          <ConnectedChips of={of} />
        </MemoryRouter>
      </RegistryProvider>
    </QueryClientProvider>,
  )
}

const of = { type: 'person', id: 'c1' } as const

describe('what one thing is connected to', () => {
  it('routes a row through the module that owns its type, not through a path of its own', () => {
    const html = render(of, groups)
    // The meetings module says where a meeting lives; the shell must not guess.
    expect(html).toContain('href="/meetings/m1"')
    // A project is the shell's own, and it has a page per project.
    expect(html).toContain('href="/projects/p1"')
  })

  it('disconnects one made by hand, not a mention', () => {
    const html = render(of, groups)
    expect(html).toContain('Second interview')
    expect(html).not.toContain('Disconnect Second interview')
    expect(html).toContain('Disconnect Job hunt')
  })

  it('says so when there is nothing, and not while it is still loading', () => {
    expect(render(of, [])).toContain('None yet')
    expect(render(of)).not.toContain('None yet')
  })
})
