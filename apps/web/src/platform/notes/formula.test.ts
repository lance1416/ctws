import katex from 'katex'
import { expect, it } from 'vitest'
import { FORMULA } from './formula'

const draw = (formula: string) =>
  // The words of the formula are in an annotation too, which is not drawn.
  katex.renderToString(formula, { ...FORMULA, throwOnError: false, output: 'html' })

it.each([
  String.raw`\href{javascript:alert(1)}{x}`,
  String.raw`\url{https://away.invalid}`,
  String.raw`\includegraphics{https://away.invalid/a.png}`,
  String.raw`\htmlClass{fixed}{x}`,
  String.raw`\htmlStyle{position:fixed}{x}`,
  String.raw`\htmlId{root}{x}`,
  String.raw`\htmlData{x=1}{x}`,
])('draws no link, picture or HTML for %s', (formula) => {
  expect(draw(formula)).not.toMatch(/<a|<img|fixed|id=|data-/)
})

it('draws nothing that would cover the page', () => {
  expect(draw(String.raw`\rule{9999em}{9999em}`)).not.toContain('9999em')
  expect(draw(String.raw`\rule{2em}{1em}`)).toContain('2em')
})
