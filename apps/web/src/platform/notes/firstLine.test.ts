import { expect, it } from 'vitest'
import { firstLine } from './firstLine'

it.each([
  ['\n- [ ] Ask Mira\n- [x] Book', 'Ask Mira'],
  ['## Numbers', 'Numbers'],
  ['> 1. [the plan](https://example.com)', 'the plan'],
  ['[@Mira Chen](ctws://person/1) agreed', '@Mira Chen agreed'],
  ['- [ ] \n\n', undefined],
])('%j is called %j', (body, name) => {
  expect(firstLine(body)).toBe(name)
})
