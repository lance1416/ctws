import { EditorState, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { expect, it } from 'vitest'
import { find, findDone, findInNote } from './find'

/** The words selected once the bar is closed on the first place. */
function found(doc: string, query: string) {
  let state = EditorState.create({ doc, extensions: findInNote })
  const view = {
    get state() {
      return state
    },
    dispatch: (spec: TransactionSpec) => (state = state.update(spec).state),
    focus: () => {},
  } as unknown as EditorView
  const { count } = find(view, query)
  findDone(view)
  const { from, to } = state.selection.main
  return [count, state.sliceDoc(from, to)]
}

it('finds words whatever their case, after letters that are longer in lower case', () => {
  expect(found('İstanbul İzmir Ankara ankara', 'ANKARA')).toEqual([2, 'Ankara'])
  expect(found('İİİİ x', 'x')).toEqual([1, 'x'])
})

it('takes what is asked for letter for letter', () => {
  expect(found('a.b (c) axb', 'a.b')).toEqual([1, 'a.b'])
  expect(found('a.b (c)/[d]', '(C)/[')).toEqual([1, '(c)/['])
})
