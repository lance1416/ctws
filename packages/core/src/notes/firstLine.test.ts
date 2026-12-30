import { expect, it } from 'vitest'
import { firstLine } from './firstLine'

it.each([
  ['\n- [ ] Ask Mira\n- [x] Book', 'Ask Mira'],
  ['## Numbers', 'Numbers'],
  ['> 1. [the plan](https://example.com)', 'the plan'],
  ['[@Mira Chen](ctws://person/1) agreed', '@Mira Chen agreed'],
  ['- [ ] Ask **Mira** about `v2`', 'Ask Mira about v2'],
  ['* [X] _Book_ ~~the~~ room', 'Book the room'],
  ['- [ ]\n\nAfter an empty box', 'After an empty box'],
  ['', undefined],
  ['- [ ] \n\n', undefined],
  ['``a` b', '``a` b'],
])('%j is called %j', (body, name) => {
  expect(firstLine(body)).toBe(name)
})
