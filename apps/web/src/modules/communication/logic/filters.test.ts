import { describe, expect, it } from 'vitest'
import {
  filterChip,
  filtersOf,
  filtersQuery,
  givenSort,
  isFiltered,
  noneSentence,
  pickedSort,
  withFilter,
  type Filters,
} from './filters'

// Thursday 22 October 2026.
const TODAY = '2026-10-22'
const LENA = { ref: 'person:0199f0d6-0000-7000-8000-00000000000a', name: 'Lena Fischer' }

const read = (search: string) => filtersOf(new URLSearchParams(search))

describe('the filters in the address', () => {
  it('are read from it and written back the same', () => {
    const search = `with=${LENA.ref}&as=cc&channel=call&direction=sent&project=p1&date=30&awaiting=1`
    const f = read(search)
    expect(f).toEqual({
      with: LENA.ref,
      as: 'cc',
      channel: 'call',
      direction: 'sent',
      project: 'p1',
      date: 30,
      awaiting: true,
    })
    expect(decodeURIComponent(withFilter(new URLSearchParams('x=1'), f).toString())).toBe(
      `x=1&${search}`,
    )
    expect(isFiltered(f)).toBe(true)
  })

  it('leave out what is not one of them, and a role with nobody', () => {
    expect(read('channel=fax&direction=up&date=12&as=cc&awaiting=yes')).toEqual({})
    expect(isFiltered({})).toBe(false)
  })

  it('ask the server for the days as dates, both ends on the account’s calendar', () => {
    expect(filtersQuery(read(`with=${LENA.ref}&as=to&date=30&awaiting=1`), TODAY)).toEqual({
      with: LENA.ref,
      as: 'to',
      from: '2026-09-23',
      to: TODAY,
      awaiting: 'true',
    })
    expect(filtersQuery({}, TODAY)).toEqual({})
  })
})

describe('the order', () => {
  it('is the one picked, else what the filters give', () => {
    expect(pickedSort(new URLSearchParams('sort=oldest'))).toBe('oldest')
    expect(pickedSort(new URLSearchParams('sort=size'))).toBeNull()
    expect(givenSort({})).toBe('newest')
    expect(givenSort({ awaiting: true })).toBe('followup')
  })
})

describe('a filter said in words', () => {
  const names = { with: LENA.name, project: 'Job hunt' }

  it('is the chip’s name and value', () => {
    const f: Filters = {
      with: LENA.ref,
      as: 'cc',
      channel: 'in_person',
      date: 30,
      direction: 'received',
    }
    expect(filterChip('with', f, names)).toEqual({ name: 'With', value: 'Lena Fischer as Cc' })
    expect(filterChip('channel', f, names)).toEqual({ name: 'Channel', value: 'In person' })
    expect(filterChip('direction', f, names)).toEqual({ name: 'Direction', value: 'Received' })
    expect(filterChip('date', f, names)).toEqual({ name: 'Date', value: 'Last 30 days' })
    expect(filterChip('project', {}, names)).toEqual({ name: 'Project', value: null })
  })

  it('is a sentence when nothing is left', () => {
    expect(noneSentence({ with: LENA.ref, channel: 'call', date: 30 }, names)).toBe(
      'No threads with Lena Fischer, by call, in the last 30 days.',
    )
    expect(
      noneSentence(
        { with: LENA.ref, as: 'from', direction: 'sent', project: 'p1', awaiting: true, date: 7 },
        names,
      ),
    ).toBe('No threads from Lena Fischer, sent, in Job hunt, in the last 7 days, awaiting a reply.')
    expect(noneSentence({ channel: 'in_person' }, names)).toBe('No threads in person.')
  })
})
