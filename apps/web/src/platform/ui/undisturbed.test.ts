import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { inPlace, watchHands } from './undisturbed'

/** As much of the page as the hands are watched on. */
class Box extends EventTarget {
  value = ''
  type = 'text'
  isConnected = true
  form: { contains: (el: unknown) => boolean } | null = null
  selectionStart: number | null = 0
  selectionEnd: number | null = 0
  closest = (_: string): unknown => null
}
class Lines extends Box {}

const ID = '01a2d691-1ae1-74f4-a685-56a3a30491f2'
let active: Box | null
let open: string | null
let isSelected: boolean
let hands: ReturnType<typeof watchHands>

beforeEach(() => {
  vi.useFakeTimers()
  ;[active, open, isSelected] = [null, null, false]
  vi.stubGlobal('HTMLInputElement', Box)
  vi.stubGlobal('HTMLTextAreaElement', Lines)
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { location: { href: `http://x/projects/p?task=${ID}` } }),
  )
  vi.stubGlobal('document', {
    get activeElement() {
      return active
    },
    querySelector: (wanted: string) => (open && wanted.includes(open) ? {} : null),
    getSelection: () => ({ isCollapsed: !isSelected }),
  })
  hands = watchHands()
  vi.advanceTimersByTime(3000)
})
afterEach(() => {
  hands.stop()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Something the person does, to `target`. */
const does = (type: string, more: object = {}, target: unknown = active) => {
  const event = new Event(type)
  for (const [key, value] of Object.entries({ target, ...more }))
    Object.defineProperty(event, key, { value })
  window.dispatchEvent(event)
}
const still = () => vi.advanceTimersByTime(2001)
const into = (box: Box) => {
  active = box
  does('focusin')
}

it('is busy for two seconds after the hands moved', () => {
  expect(hands.areBusy()).toBe(false)
  does('pointermove', { buttons: 0 })
  expect(hands.areBusy()).toBe(true)
  still()
  expect(hands.areBusy()).toBe(false)
})

it('is busy while a button is down, also let go outside the window', () => {
  does('pointerdown')
  still()
  expect(hands.areBusy()).toBe(true)
  does('pointermove', { buttons: 0 })
  still()
  expect(hands.areBusy()).toBe(false)
})

it('is busy while something is open, or a text is selected', () => {
  open = '[role="menu"]'
  expect(hands.areBusy()).toBe(true)
  open = null
  isSelected = true
  expect(hands.areBusy()).toBe(true)
  isSelected = false
  const box = new Box()
  into(box)
  still()
  box.selectionEnd = 4
  expect(hands.areBusy()).toBe(true)
})

it.each(['keydown', 'input', 'focusin'])(
  'an IME whose box was taken away while it composed is over at the next %s',
  (type) => {
    does('compositionstart')
    still()
    expect(hands.areBusy()).toBe(true)
    does(type, { isComposing: false })
    still()
    expect(hands.areBusy()).toBe(false)
  },
)

it('an IME that composes is not over by its own keys', () => {
  does('compositionstart')
  does('keydown', { isComposing: true, key: 'a' })
  still()
  expect(hands.areBusy()).toBe(true)
})

it('is busy with words that are typed and not sent, in the box or beside it', () => {
  const box = new Box()
  into(box)
  still()
  expect(hands.areBusy()).toBe(false)
  box.value = 'Buy'
  does('input')
  still()
  expect(hands.areBusy()).toBe(true)
  const day = new Box()
  box.form = { contains: (el) => el === day }
  active = day
  expect(hands.areBusy()).toBe(true)
  active = box
  does('keydown', { key: 'Enter', isComposing: false })
  still()
  expect(hands.areBusy()).toBe(false)
})

it('is busy in a box that had a name as it was opened, emptied too', () => {
  const box = Object.assign(new Box(), { value: 'Keys' })
  into(box)
  still()
  expect(hands.areBusy()).toBe(true)
  box.value = ''
  does('input')
  still()
  expect(hands.areBusy()).toBe(true)
  does('keydown', { key: 'Escape', isComposing: false })
  still()
  expect(hands.areBusy()).toBe(false)
})

it.each(['search', 'checkbox', 'range', 'color'])('a box of type %s holds no text', (type) => {
  const box = Object.assign(new Box(), { type, value: 'on' })
  into(box)
  does('input')
  still()
  expect(hands.areBusy()).toBe(false)
})

it('says what is written in for as long as the focus is in the editor', () => {
  expect(hands.writtenIn()).toEqual([])
  into(Object.assign(new Box(), { closest: (of: string) => (of === '.cm-editor' ? {} : null) }))
  vi.advanceTimersByTime(10 * 60_000)
  expect(hands.writtenIn()).toEqual([ID])
  active = null
  expect(hands.writtenIn()).toEqual([])
})

it('hears nothing any more once it is stopped', () => {
  hands.stop()
  does('pointerdown')
  expect(hands.areBusy()).toBe(false)
})

it('keeps the rows in sight where they are, for a second or until the person scrolls', () => {
  let drawn = () => {}
  const disconnect = vi.fn()
  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(run: () => void) {
        drawn = run
      }
      observe = () => {}
      disconnect = disconnect
    },
  )
  const row = {
    at: 50,
    isConnected: true,
    getBoundingClientRect: () => ({ top: row.at, height: 20 }),
  }
  const moved = {
    at: 90,
    isConnected: true,
    getBoundingClientRect: () => ({ top: moved.at, height: 20 }),
  }
  const list = {
    scrollTop: 300,
    style: { overflowAnchor: '' },
    getBoundingClientRect: () => ({ top: 0, bottom: 400 }),
    querySelectorAll: () => [row, moved],
  }
  vi.stubGlobal('document', { activeElement: null, body: {}, querySelectorAll: () => [list] })
  // A row over them went; the other went to another place in the list as well.
  inPlace(() => {
    row.at = 30
    moved.at = 200
  })
  drawn()
  expect(list.scrollTop).toBe(280)
  expect(list.style.overflowAnchor).toBe('none')
  window.dispatchEvent(new Event('wheel'))
  expect(disconnect).toHaveBeenCalledOnce()
  expect(list.style.overflowAnchor).toBe('')

  inPlace(() => {})
  vi.advanceTimersByTime(1000)
  expect(disconnect).toHaveBeenCalledTimes(2)
})

it('leaves a list at its top alone: what is new there is to be seen', () => {
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe = () => {}
      disconnect = () => {}
    },
  )
  const list = { scrollTop: 0, style: { overflowAnchor: '' }, querySelectorAll: () => [] }
  vi.stubGlobal('document', { activeElement: null, body: {}, querySelectorAll: () => [list] })
  inPlace(() => {})
  expect(list.style.overflowAnchor).toBe('')
  vi.advanceTimersByTime(1000)
})
