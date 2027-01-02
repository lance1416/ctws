import { beforeEach, expect, it, vi } from 'vitest'

// What mermaid is told and when it is not let draw. How it draws is the browser's to show.

const nodes = vi.hoisted(() => ({ now: [] as { img?: string }[] }))
const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (id: string) => ({ svg: `<svg id="${id}"/>` })),
  mermaidAPI: { getDiagramFromText: vi.fn() },
}))
vi.mock('mermaid', () => ({ default: mermaid }))
vi.mock('../ui/theme', () => ({ shownScheme: () => 'light' }))

vi.stubGlobal('ResizeObserver', class {})
vi.stubGlobal('document', { documentElement: {} })
vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))

const { diagramFault, drawDiagram } = await import('./drawDiagram')

beforeEach(() => {
  vi.clearAllMocks()
  mermaid.mermaidAPI.getDiagramFromText.mockImplementation(async (text: string) => ({
    text,
    db: { getData: () => ({ nodes: nodes.now }) },
  }))
})

it('lets no diagram turn HTML labels on: mermaid puts them in the page as it measures them', async () => {
  nodes.now = []
  await drawDiagram('graph TD; A-->B')
  const [config] = mermaid.initialize.mock.calls[0]!
  expect(config.htmlLabels).toBe(false)
  expect(config.secure).toEqual(expect.arrayContaining(['securityLevel', 'htmlLabels']))
})

it.each([
  'https://away.invalid/a.png',
  '//away.invalid/a.png',
  ' HTTPS:away.invalid/a',
  '/mine.png',
])('draws no diagram that would fetch a picture as it is drawn: %s', async (img) => {
  nodes.now = [{}, { img }]
  const fault = await drawDiagram(`flowchart TD; A@{ img: "${img}" }`).catch((e: unknown) => e)
  expect(diagramFault(fault)).toBe('Couldn’t draw the diagram: it asks for a picture')
  expect(mermaid.render).not.toHaveBeenCalled()
})

it.each([
  'fill:url(https://away.invalid/a)',
  'fill:URL( "//away.invalid/a")',
  'fill:url(https:away.invalid/a)',
  String.raw`fill:u\72l(//away.invalid/a)`,
  String.raw`fill:url(\2f\2f away.invalid/a)`,
  "background:image-set('a' type('b') 1x, '//away.invalid/a' 2x)",
  '@import "//away.invalid/a"',
])('draws none whose style would fetch one: %s', async (style) => {
  nodes.now = []
  const fault = await drawDiagram(`classDiagram\nstyle A ${style}`).catch((e: unknown) => e)
  expect(diagramFault(fault)).toBe('Couldn’t draw the diagram: it asks for a picture')
  expect(mermaid.render).not.toHaveBeenCalled()
})

it.each([
  'A->>B: curl(https://a.test)',
  'A->>B: src(id)',
  'A-->B: see https://a.test',
  'x:url(#a)',
])('draws words that only look like it: %s', async (words) => {
  nodes.now = []
  await drawDiagram(words)
  expect(mermaid.render).toHaveBeenCalledOnce()
})

it('draws one whose picture is written in it, and a kind that has no such data', async () => {
  nodes.now = [{ img: 'data:image/png;base64,AAAA' }]
  await drawDiagram('flowchart TD; A@{ img: "data:" }')
  mermaid.mermaidAPI.getDiagramFromText.mockResolvedValue({ db: {}, text: '' })
  await drawDiagram('sequenceDiagram; A->>B: x')
  expect(mermaid.render).toHaveBeenCalledTimes(2)
})

it('draws one at a time: mermaid keeps what it read of a diagram for all of them', async () => {
  nodes.now = []
  const order: string[] = []
  mermaid.mermaidAPI.getDiagramFromText.mockImplementation(async (source: string) => {
    order.push(`read ${source}`)
    await Promise.resolve()
    return { db: {}, text: '' }
  })
  mermaid.render.mockImplementation(async (id: string) => {
    order.push('drawn')
    return { svg: id }
  })
  await Promise.all([drawDiagram('one'), drawDiagram('two')])
  expect(order).toEqual(['read one', 'drawn', 'read two', 'drawn'])
})
