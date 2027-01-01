import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../auth/useMe', () => ({ useMe: () => ({ data: { id: 'user-1' } }) }))
vi.mock('../projects', () => ({ useEveryProject: () => ({ isSuccess: true, data: [] }) }))
vi.mock('../registry', () => ({ useRegistry: () => ({ firstSteps: [], creates: [] }) }))
vi.mock('../creates', async () => {
  const { createContext } = await import('react')
  return { NewContext: createContext(() => {}) }
})

const T = '0190a7c2-6f00-7000-8000-00000000000a'

afterEach(() => vi.unstubAllGlobals())

/** Whether a page just loaded at `pathname` shows it, where the browser has this one closed. */
async function isShown(pathname: string, closed: string) {
  vi.resetModules()
  vi.stubGlobal('window', { location: { pathname } })
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key === closed ? 'closed' : null) })
  const { StartHere } = await import('./StartHere')
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <StartHere />
    </MemoryRouter>,
  )
  return html.includes('Start here')
}

it('closed in one workspace, it is still there in the other', async () => {
  const [mine, ours] = ['ctws.start-here.user-1', `t/${T}:ctws.start-here.user-1`]
  expect(await isShown('/', mine)).toBe(false)
  expect(await isShown(`/t/${T}`, mine)).toBe(true)
  expect(await isShown(`/t/${T}`, ours)).toBe(false)
  expect(await isShown('/', ours)).toBe(true)
})
