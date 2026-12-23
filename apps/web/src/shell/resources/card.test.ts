import { fileId, idFrom, personId, resourceId, type ResourceResponse } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { cardOf } from './card'

const icon = idFrom(fileId, '0190a000-0000-7000-8000-000000000003')
const preview = {
  title: 'Atlas design notes',
  siteName: 'Example Blog',
  iconId: icon,
  imageId: null,
}
const link: ResourceResponse = {
  id: idFrom(resourceId, '0190a000-0000-7000-8000-000000000001'),
  owner: { type: 'person', id: idFrom(personId, '0190a000-0000-7000-8000-000000000002') },
  url: 'https://www.example.com/notes/atlas',
  name: null,
  rank: 'a0',
  pinnedRank: null,
  preview: null,
  previewState: 'none',
  createdAt: '2026-10-20T10:00:00.000Z',
}
const done: ResourceResponse = { ...link, preview, previewState: 'done' }
const pending: ResourceResponse = { ...link, previewState: 'pending' }

describe('the card of a link', () => {
  it('is none while it is first fetched, and when there is nothing to show', () => {
    expect(cardOf(pending)).toBeNull()
    expect(cardOf(link)).toBeNull()
  })

  it('has the site, the title and the pictures that were kept', () => {
    expect(cardOf(done)).toEqual({
      site: 'Example Blog',
      title: 'Atlas design notes',
      icon: `/api/v1/files/${icon}`,
      picture: null,
    })
  })

  it('says the host and the address for what the page did not give', () => {
    const bare = { ...done, preview: { ...preview, title: null, siteName: null } }
    expect(cardOf(bare)).toMatchObject({ site: 'example.com', title: 'example.com/notes/atlas' })
  })

  it('stays while it is fetched again', () => {
    expect(cardOf({ ...done, previewState: 'pending' })?.title).toBe('Atlas design notes')
  })

  it('goes by its own name first', () => {
    expect(cardOf({ ...done, name: 'Spec' })?.title).toBe('Spec')
  })
})
