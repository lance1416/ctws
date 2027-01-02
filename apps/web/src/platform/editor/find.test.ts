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

it('reads past the `\` in a mention’s words, which is not drawn', () => {
  const doc = String.raw`[@Pay \$5 \[net\]](ctws://task/x) $5 and [net]`
  expect(found(doc, '$5')).toEqual([2, String.raw`\$5`])
  expect(found(doc, '5 [net]')).toEqual([1, String.raw`5 \[net\]`])
  expect(found(doc, String.raw`\$5`)).toEqual([1, String.raw`\$5`])
  expect(found(String.raw`[@C:\\x](ctws://task/x)`, String.raw`C:\x`)).toEqual([
    1,
    String.raw`C:\\x`,
  ])
})
