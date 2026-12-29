import { idFrom, projectId, type ProjectResponse, workspaceId } from '@ctws/contracts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { registry } from '../../app/registry'
import { RegistryProvider } from '../registry'
import { archivedProjectsQuery, projectsQuery } from './api'
import { DeleteProject } from './DeleteProject'

const project = (id: string, over: Partial<ProjectResponse> = {}): ProjectResponse => ({
  id: idFrom(projectId, id),
  workspaceId: workspaceId.parse('00000000-0000-7000-8000-000000000000'),
  name: id,
  color: 'amber',
  initials: 'P',
  isInbox: false,
  rank: 'a0',
  archivedAt: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  columns: {},
  stages: [],
  latestLine: null,
  purpose: null,
  endDate: null,
  ...over,
})

function render(id: string, live: ProjectResponse[], archived: ProjectResponse[]) {
  const client = new QueryClient()
  client.setQueryData(projectsQuery().queryKey, live)
  client.setQueryData(archivedProjectsQuery().queryKey, archived)
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RegistryProvider value={registry}>
        <MemoryRouter>
          <DeleteProject id={idFrom(projectId, id)} />
        </MemoryRouter>
      </RegistryProvider>
    </QueryClientProvider>,
  )
}

describe('deleting a project', () => {
  it('is offered for an archived project too', () => {
    const shelved = project('old', { archivedAt: '2026-10-02T00:00:00.000Z' })
    expect(render('old', [project('inbox', { isInbox: true })], [shelved])).toContain('Delete old')
  })

  it('is not offered for the inbox', () => {
    expect(render('inbox', [project('inbox', { isInbox: true })], [])).toBe('')
  })
})
