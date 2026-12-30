import { describe, expect, it } from 'vitest'
import { said } from './said'

describe('said', () => {
  it('reads a note as words, with none of its marks', () => {
    expect(
      said(
        '## Next steps\n- [ ] Practise **system design**\n- [x] Send `CV.pdf`\n1. Ask *when*\n> ~~No~~ _yes_',
      ),
    ).toBe('Practise system design,\nSend CV.pdf,\nAsk when\nNo yes')
  })

  it('keeps the items of a list apart', () => {
    expect(said('- Ask Mira\n\n- Book the room.\n- Send them\n\nThen lunch')).toBe(
      'Ask Mira,\nBook the room.\nSend them\nThen lunch',
    )
  })

  it('says a line and the task made of it once', () => {
    const made = '[@Ask Mira](ctws://task/01990000-0000-7000-8000-000000000001)'
    expect(said(`- [ ] Ask Mira ${made}\n- Book the room`)).toBe('Ask Mira,\nBook the room')
  })

  it('leaves what only looks like a mark', () => {
    expect(said('2 * 3 * 4, snake_case_name, [ ] in a line')).toBe(
      '2 * 3 * 4, snake_case_name, [ ] in a line',
    )
  })
})
