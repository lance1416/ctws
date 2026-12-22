import { history, undo } from '@codemirror/commands'
import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { difference } from './difference'

/** A text in the editor: written here, changed elsewhere, and undone. */
const editor = (doc: string) => {
  let state = EditorState.create({ doc, extensions: history() })
  const run = (spec: TransactionSpec) => (state = state.update(spec).state)
  return {
    text: () => state.doc.toString(),
    write: (from: number, to: number, insert: string) =>
      run({ changes: { from, to, insert }, userEvent: 'input' }),
    elsewhere: (now: string) =>
      run({
        changes: difference(state.doc.toString(), now),
        annotations: Transaction.addToHistory.of(false),
      }),
    undo: () => undo({ state, dispatch: (tr) => (state = tr.state) }),
  }
}

describe('what changed between two texts', () => {
  it('makes the one into the other, whatever lines came, went or changed', () => {
    const texts = ['', '\n', 'a', 'a\n', '\na', 'a\nb', 'b\na', 'a\nb\nc', 'c\n\na\n', 'ab\nb\ncd']
    for (const was of texts)
      for (const now of texts) {
        const state = EditorState.create({ doc: was })
        const got = state.update({ changes: difference(was, now) }).state.doc.toString()
        expect(got, JSON.stringify([was, now])).toBe(now)
      }
  })

  it('leaves alone what lies between two changes', () => {
    expect(difference('one\ntwo\nthree', 'one!\ntwo\nthree!')).toEqual([
      { from: 3, to: 3, insert: '!' },
      { from: 13, to: 13, insert: '!' },
    ])
  })
})

describe('undo after a change from elsewhere', () => {
  it('takes back what was written here, and only that', () => {
    const e = editor('Call\nAsk\nPack')
    e.write(8, 8, ' Sakura')
    e.elsewhere('Zero\nCall\nAsk Sakura\nPack, twice')
    e.undo()
    expect(e.text()).toBe('Zero\nCall\nAsk\nPack, twice')
    e.undo()
    expect(e.text()).toBe('Zero\nCall\nAsk\nPack, twice')
  })

  it('puts back what was deleted here where it was', () => {
    const e = editor('Call\nAsk Sakura\nPack')
    e.write(8, 15, '')
    e.elsewhere('Zero\nCall\nAsk\nPack')
    e.undo()
    expect(e.text()).toBe('Zero\nCall\nAsk Sakura\nPack')
  })
})
