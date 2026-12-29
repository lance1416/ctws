import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { AreaPage } from './AreaPage'
import { FilterChip } from './FilterChip'
import { inGroups } from './groups'
import { MoreRows } from './MoreRows'
import { useListText } from './useListText'
import { countWords, failedWords, loadingWords, resultWords } from './words'

const draw = (node: ReactNode, at = '/people') =>
  renderToStaticMarkup(<MemoryRouter initialEntries={[at]}>{node}</MemoryRouter>)

it('says how many, with one and with thousands', () => {
  expect(countWords(1, 'person', 'people')).toBe('1 person')
  expect(resultWords(20, 1240, 'thread', 'threads')).toBe('20 of 1,240 threads')
})

it('says which rows are on their way, the last page cut at the end', () => {
  expect(loadingWords(200, 1240, 200)).toBe('Loading 201 to 400 of 1,240')
  expect(loadingWords(1200, 1240, 200)).toBe('Loading 1,201 to 1,240 of 1,240')
  expect(failedWords(200, 1240)).toBe('Couldn’t load the rest. 200 of 1,240 shown')
})

it('puts rows under one head each, in the order they come', () => {
  expect(inGroups(['Bo', 'Ann', 'Bea'], (n) => n.charAt(0))).toEqual([
    { head: 'B', rows: ['Bo', 'Bea'] },
    { head: 'A', rows: ['Ann'] },
  ])
})

const NAMES = ['Ann', 'Bo', 'Bea']

function Names() {
  const search = useListText()
  const rows = NAMES.filter((n) => n.toLowerCase().includes(search.text.toLowerCase()))
  return (
    <AreaPage
      title="People"
      total={NAMES.length}
      words={['person', 'people']}
      search={{ label: 'Find a person', ...search }}
      narrowed={search.text === '' ? null : { shown: rows.length, onClear: () => search.type('') }}
    >
      {rows.join(' ')}
    </AreaPage>
  )
}

it('opens whole, with the total and nothing to clear', () => {
  const html = draw(<Names />)
  expect(html).toContain('Ann Bo Bea')
  expect(html).toMatch(/data-total[^>]*>3</)
  expect(html).not.toContain('Clear filters')
})

it('keeps the total while the search its address has narrows the list', () => {
  const html = draw(<Names />, '/people?q=b')
  expect(html).toContain('2 of 3 people')
  expect(html).toContain('Clear filters')
  expect(html).toContain('value="b"')
  expect(html).toMatch(/data-total[^>]*>3</)
})

it('shows a filter’s number only while it is off', () => {
  const chip = (on: boolean) => (
    <FilterChip icon={() => null} count={48} on={on} onToggle={() => {}}>
      In touch, last 30 days
    </FilterChip>
  )
  expect(draw(chip(false))).toContain('48')
  expect(draw(chip(true))).not.toContain('48')
  expect(draw(chip(true))).toContain('aria-pressed="true"')
})

it('offers the rest again when it did not load, and is gone when all is there', () => {
  const more = (shown: number) =>
    draw(
      <MoreRows shown={shown} total={1240} page={200} loading={false} failed onMore={() => {}} />,
    )
  expect(more(200)).toContain('Try again')
  expect(more(1240)).toBe('')
})
