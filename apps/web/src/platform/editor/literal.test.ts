import { history } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorSelection, EditorState, type StateCommand } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { canLink } from './askedLink'
import { toggleBold, toggleItalic, toggleLineMark } from './commands'
import { taskOfLine } from './lineToTask'

/** The text with `‸` where the cursor is. */
const state = (marked: string) => {
  const at = marked.indexOf('‸')
  return EditorState.create({
    doc: marked.replace('‸', ''),
    selection: EditorSelection.cursor(at),
    extensions: [markdown({ base: markdownLanguage }), history()],
  })
}

const after = (marked: string, command: StateCommand) => {
  let now = state(marked)
  command({ state: now, dispatch: (tr) => (now = tr.state) })
  return now.doc.toString()
}

const BLOCKS = [
  ['a fence’s line', '```mermaid\ngraph TD\n  A‸ --> B\n```'],
  ['the fence that opens', '```mer‸maid\ngraph TD\n```'],
  ['the fence that closes', '```\ncode\n```‸'],
  ['a fence never closed', '```\nco‸de'],
  ['indented code', 'Words\n\n    let a‸ = 1'],
  ['a maths block', '$$\na + b‸\n$$'],
] as const

const LINES = [
  ['the line after a block', '```\ncode\n```\nPlain‸ words'],
  ['the line before a block', 'Plain‸ words\n```\ncode\n```'],
  ['a line with some code', 'Run `pnpm test` to‸day'],
  ['a line with some maths', 'Add $a + b$ to‸day'],
] as const

describe('in code and maths', () => {
  it.each(BLOCKS)('%s takes no task, link or mark', (_, text) => {
    const plain = text.replace('‸', '')
    expect(taskOfLine(state(text))).toBeNull()
    expect(canLink(state(text))).toBe(false)
    for (const command of [toggleBold, toggleItalic, toggleLineMark('- ')])
      expect(after(text, command)).toBe(plain)
  })

  it.each(LINES)('%s is a line like any other', (_, text) => {
    expect(taskOfLine(state(text))).not.toBeNull()
    expect(canLink(state(text))).toBe(true)
    expect(after(text, toggleBold)).not.toBe(text.replace('‸', ''))
  })

  it.each(['Run `a‸b`', 'Add $a‸b$'])('writes no bold between the marks of %s', (text) => {
    expect(after(text, toggleBold)).toBe(text.replace('‸', ''))
  })
})
