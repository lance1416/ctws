import { describe, expect, it } from 'vitest'
import { resourceLook, thingAddress } from './resources'

describe('resourceLook', () => {
  it.each([
    ['https://github.com/ctws/ctws/pull/123', 'github-pr', '#123', 'GitHub'],
    ['https://github.com/ctws/ctws/issues/7', 'github-issue', '#7', 'GitHub'],
    ['https://github.com/ctws/ctws', 'github', 'ctws/ctws', 'GitHub'],
    ['https://docs.google.com/document/d/abc/edit', 'google-doc', 'Google Doc', 'Google Docs'],
    ['https://docs.google.com/spreadsheets/d/abc', 'google-sheet', 'Google Sheet', 'Google Sheets'],
    [
      'https://docs.google.com/presentation/d/abc',
      'google-slides',
      'Google Slides',
      'Google Slides',
    ],
    ['https://drive.google.com/drive/folders/abc', 'google-drive', 'Drive folder', 'Google Drive'],
    ['https://www.overleaf.com/project/abc', 'overleaf', 'Overleaf project', 'Overleaf'],
    ['https://www.figma.com/design/abc/Board', 'figma', 'Figma file', 'Figma'],
    ['https://martinfowler.com/articles/x.html', 'web', 'martinfowler.com', 'martinfowler.com'],
  ])('%s', (url, service, label, source) => {
    expect(resourceLook(url)).toEqual({ service, label, source })
  })

  it('reads only the address: a GitHub path that is not a PR or issue is the repository', () => {
    expect(resourceLook('https://github.com/ctws/ctws/actions').service).toBe('github')
  })

  it('treats something that is not an address as plain web with the text as its label', () => {
    expect(resourceLook('not a url')).toEqual({ service: 'web', label: 'not a url', source: '' })
  })
})

describe('thingAddress', () => {
  const id = '01a2c3a3-8743-7030-8bd1-df65092ce39a'
  const task = '01a2c3a3-916b-7580-be27-0e4280dfecee'
  it.each([
    [`http://localhost:3302/projects/${id}`, 'project', id],
    [`https://ctws.example.com/people/${id}/`, 'person', id],
    [`https://ctws.example.com/communication/${id.toUpperCase()}`, 'communication', id],
    [`https://ctws.example.com/projects/${id}?task=${task}`, 'task', task],
    [`https://ctws.example.com/today?task=${task}`, 'task', task],
    [`https://ctws.example.com?task=${task}`, 'task', task],
  ])('%s', (url, type, of) => {
    expect(thingAddress(url)).toEqual({ type, id: of })
  })

  it.each([
    `https://ctws.example.com/meetings/${id}?at=2026-06-10T09:00`,
    `https://ctws.example.com/projects/${id}?task=${task}&tab=board`,
    `https://ctws.example.com/projects/${id}?inspect=person:${task}`,
    `https://ctws.example.com/projects/${id}?task=1`,
    `https://ctws.example.com/projects/${id}#stage`,
    `https://ctws.example.com/projects/${id}/edit`,
    `https://ctws.example.com/communication/threads/${id}`,
    'https://ctws.example.com/projects/new',
    'https://ctws.example.com/projects/01a2c3a3-8743-7030-8bd1',
    `https://ctws.example.com/files/${id}`,
  ])('is no one thing: %s', (url) => {
    expect(thingAddress(url)).toBeNull()
  })
})
