import { describe, expect, it } from 'vitest'
import { said } from './said'

describe('said', () => {
  it('reads a note as words, with none of its marks', () => {
    expect(
      said(
        '## Next steps\n- [ ] Practise **system design**\n- [x] Send `CV.pdf`\n1. Ask *when*\n> ~~No~~ _yes_',
      ),
    ).toBe('Practise system design\nSend CV.pdf\nAsk when\nNo yes')
  })

  it('leaves what only looks like a mark', () => {
    expect(said('2 * 3 * 4, snake_case_name, [ ] in a line')).toBe(
      '2 * 3 * 4, snake_case_name, [ ] in a line',
    )
  })
})
