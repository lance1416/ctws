import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState, type Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { type AskedLink, linkPlace, putLink } from './askedLink'

const PAY = 'https://example.com/pay'

/** The text with its cursor at `‸`, or what is between two of them picked. */
function open(text: string): EditorState {
  const [before = '', picked, after] = text.split('‸')
  const doc = text.replaceAll('‸', '')
  const anchor = before.length
  const head = after === undefined ? anchor : anchor + picked!.length
  const state = EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: markdown({ base: markdownLanguage }),
  })
  ensureSyntaxTree(state, doc.length, 5000)
  return state
}

const known = (text: string): AskedLink => {
  const { name, address } = linkPlace(open(text))
  return { name, address }
}

function put(text: string, link: AskedLink): string {
  let state = open(text)
  putLink(link)({ state, dispatch: (tr: Transaction) => (state = tr.state) })
  const { head } = state.selection.main
  return `${state.sliceDoc(0, head)}‸${state.sliceDoc(head)}`
}

describe('the link button', () => {
  it('knows the words picked, or the link the cursor is in', () => {
    expect(known('Pay ‸here‸ today')).toEqual({ name: 'here', address: '' })
    expect(known('- ‸Pay here ‸')).toEqual({ name: 'Pay here', address: '' })
    expect(known(`See [the b‸ill](${PAY}).`)).toEqual({ name: 'the bill', address: PAY })
    expect(known(`See ${PAY}‸`)).toEqual({ name: '', address: PAY })
    expect(known(`See ‸${PAY}‸ now`)).toEqual({ name: '', address: PAY })
    expect(known('Pay ‸')).toEqual({ name: '', address: '' })
  })

  it('knows the address in a link that opens nothing', () => {
    expect(known(`[https://exam‸ple.com/pay]()`)).toEqual({ name: '', address: PAY })
    expect(known('[the b‸ill]()')).toEqual({ name: 'the bill', address: '' })
  })

  it('puts the address where a link has it, never an empty pair of brackets', () => {
    expect(put('Pay ‸here‸ today', { name: 'here', address: PAY })).toBe(
      `Pay [here](${PAY})‸ today`,
    )
    expect(put('Pay ‸', { name: '', address: PAY })).toBe(`Pay ${PAY}‸`)
    expect(put('Pay ‸', { name: 'the bill', address: PAY })).toBe(`Pay [the bill](${PAY})‸`)
    expect(put(`[${PAY.slice(0, 9)}‸${PAY.slice(9)}]()`, { name: '', address: PAY })).toBe(
      `${PAY}‸`,
    )
    expect(put(`See [the b‸ill](${PAY}).`, { name: 'it', address: `${PAY}2` })).toBe(
      `See [it](${PAY}2)‸.`,
    )
  })

  it('keeps an address on its own apart from the words, and whole', () => {
    expect(put('Pay‸now', { name: '', address: PAY })).toBe(`Pay ${PAY}‸ now`)
    expect(put('(‸)', { name: '', address: PAY })).toBe(`(${PAY}‸)`)
    expect(put('‸', { name: '', address: 'https://example.com/a_(b)' })).toBe(
      '<https://example.com/a_(b)>‸',
    )
    expect(put('‸', { name: '', address: 'http://localhost:3000/x' })).toBe(
      '<http://localhost:3000/x>‸',
    )
    expect(put('‸', { name: '', address: 'mailto:mira@example.com' })).toBe(
      '<mailto:mira@example.com>‸',
    )
  })

  it('goes after what a link cannot go inside, and takes no words over two lines', () => {
    const mention = '[@Mira Chen](ctws://person/1)'
    expect(put('Ask [@Mira‸ Chen](ctws://person/1)', { name: 'x', address: PAY })).toBe(
      `Ask ${mention}[x](${PAY})‸`,
    )
    expect(put('‸one\ntwo‸', { name: 'x', address: PAY })).toBe(`one\ntwo[x](${PAY})‸`)
    expect(put('Run `a‸b`', { name: 'x', address: PAY })).toBe(`Run \`ab\`[x](${PAY})‸`)
  })
})
