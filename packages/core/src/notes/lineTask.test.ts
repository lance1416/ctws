import { describe, expect, it } from 'vitest'
import { mentionLink } from '../mentions'
import { lineTask } from './lineTask'

const ID = '00000000-0000-4000-8000-000000000001'

describe('lineTask', () => {
  it.each([
    ['- [ ] Draft the brief', 'Draft the brief'],
    ['  * [x] Draft the brief ', 'Draft the brief'],
    ['2. Ask Sam', 'Ask Sam'],
    ['## Next steps', 'Next steps'],
    ['> - Ask Sam', 'Ask Sam'],
    ['Send **the** `v2` contract', 'Send the v2 contract'],
    [`Ask ${mentionLink('person', ID, 'Sam [HR]')} about pay`, 'Ask @Sam [HR] about pay'],
    ['2 * 3 * 4', '2 * 3 * 4'],
  ])('%s', (line, title) => expect(lineTask(line)).toBe(title))

  it.each(['', '   ', '- [ ] ', '---', '#', '```'])('nothing for "%s"', (line) =>
    expect(lineTask(line)).toBeNull(),
  )

  it('nothing for a line that has become a task, but one that names another is still a line', () => {
    const made = mentionLink('task', ID, 'Draft [v2]')
    expect(lineTask(`- [ ] Draft [v2] ${made}`)).toBeNull()
    expect(lineTask(`- [ ] Talk about ${made}`)).toBe('Talk about @Draft [v2]')
  })
})
