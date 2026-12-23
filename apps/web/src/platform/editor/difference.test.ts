import { history, undo } from '@codemirror/commands'
import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { difference } from './difference'
import { ownText } from './ownText'

/** A text in the editor: written here, changed elsewhere, and undone. */
const editor = (doc: string) => {
  let state = EditorState.create({ doc, extensions: [history(), ownText] })
  const run = (spec: TransactionSpec) => (state = state.update(spec).state)
  return {
    text: () => state.doc.toString(),
    write: (from: number, to: number, insert: string) =>
      run({ changes: { from, to, insert }, userEvent: 'input' }),
    elsewhere: (now: string) =>
      run({
        changes: difference(state.doc.toString(), now, state.field(ownText)),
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

describe('what Undo takes back once words from elsewhere are in', () => {
  /** `own` written into `doc` in turn, then `now` from elsewhere, and all of it undone. */
  const undone = (doc: string, own: [at: number, words: string][], now: string) => {
    const e = editor(doc)
    for (const [at, words] of own) e.write(at, at, words)
    e.elsewhere(now)
    expect(e.text()).toBe(now)
    for (let i = 0; i <= own.length; i++) e.undo()
    return e.text()
  }

  it('is its own words alone, theirs whole with their spaces', () => {
    const more: [number, string][] = [
      [4, ' one'],
      [8, ' more'],
    ]
    expect(undone('note', more, 'note two one more')).toBe('note two')
    expect(undone('note', more, 'note one more two')).toBe('note two')
    expect(undone('note', [[0, 'one ']], 'one two note')).toBe('two note')
    expect(undone('note', [[0, 'one ']], 'two one note')).toBe('two note')
    expect(undone('a\nb', [[1, '\nown']], 'a\ntheirs\nown\nb')).toBe('a\ntheirs\nb')
    expect(undone('a\nb', [[1, '\nown']], 'a\nown\ntheirs\nb')).toBe('a\ntheirs\nb')
    expect(undone('你', [[1, '好']], '你们好')).toBe('你们')
  })

  it('is taken back where theirs changed the line on both sides of it', () => {
    expect(undone('note end', [[4, ' one']], 'A note two one end!')).toBe('A note two end!')
  })

  it('leaves gone what was taken away elsewhere, the space before own words not with it', () => {
    expect(undone('note two', [[8, ' one']], 'note one')).toBe('note')
    expect(undone('two note', [[0, 'one ']], 'one note')).toBe('note')
  })
})
