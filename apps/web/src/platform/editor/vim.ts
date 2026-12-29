import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { isMac } from '../keyboard/keys'
import { openLinkAtCursor } from './links'
import { scrollerOf, sightOf } from './sight'

/**
 * Vim's keys in the editor: off unless the account turns them on, never on a phone. The account
 * keeps the choice; this is the page's copy, kept in the browser too so a reload starts as the
 * account was left, every access wrapped as `localStorage` throws in a private window. The keys
 * themselves are fetched the first time an editor needs them.
 */
const KEY = 'ctws.editor.vim'
const EVENT = 'ctws:vim-changed'

/** What this tab was last told, for when `localStorage` cannot hold it. */
let inThisTab = false

function vimKeysOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return inThisTab
  }
}

export function setVimKeys(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // Not remembered across reloads; this tab still honours it.
    inThisTab = on
  }
  window.dispatchEvent(new Event(EVENT))
}

/** The custom event keeps this tab's editors in step; `storage` only fires in other tabs. */
export function useVimKeys(): boolean {
  const [on, setOn] = useState(vimKeysOn)
  useEffect(() => {
    const sync = () => setOn(vimKeysOn())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  return on
}

type VimModule = typeof import('@replit/codemirror-vim')
let loaded: Promise<VimModule> | null = null
let ready: VimModule | null = null

/** The keys, fetched once, where an editor first takes them. */
export const loadVim = () =>
  (loaded ??= import('@replit/codemirror-vim').then((m) => {
    // Vim's two that the package leaves out: a Mac's editor would delete a letter for the one, and
    // change two round for the other.
    m.Vim.map('<C-h>', 'h', '')
    m.Vim.mapCommand('<C-t>', 'idle', 'idle', {}, {})
    // The editor's own that would write in NORMAL.
    m.Vim.map('<S-CR>', '<CR>', '')
    // Left out for a selection, where the editor's own would split the line.
    m.Vim.map('<CR>', '+', 'visual')
    for (const key of ['<C-A-h>', '<A-BS>', '<M-BS>']) m.Vim.mapCommand(key, 'idle', 'idle', {}, {})
    // A Mac's page down, in the middle of typing; elsewhere it is the paste key.
    if (isMac) m.Vim.mapCommand('<C-v>', 'idle', 'idle', {}, { context: 'insert' })
    m.Vim.defineAction('openLink', (cm) => openLinkAtCursor(cm.cm6))
    m.Vim.mapCommand('gx', 'action', 'openLink', {}, { context: 'normal' })
    m.Vim.defineAction('put', put)
    m.Vim.mapCommand('p', 'action', 'put', { after: true, isEdit: true }, { isEdit: true })
    m.Vim.mapCommand('P', 'action', 'put', { after: false, isEdit: true }, { isEdit: true })
    m.Vim.defineAction('join', join)
    m.Vim.mapCommand('J', 'action', 'join', {}, { context: 'visual', isEdit: true })
    m.Vim.mapCommand(
      'gJ',
      'action',
      'join',
      { keepSpaces: true },
      { context: 'visual', isEdit: true },
    )
    m.Vim.defineAction('setRegister', setRegister)
    escapeOnce(m.Vim)
    squareBlocks(m.Vim)
    return (ready = m)
  }))

type VimApi = VimModule['Vim']
type VimAction = Parameters<VimApi['defineAction']>[1]
type VimEditor = Parameters<VimAction>[0]

/**
 * A block's lines written down from `line` at column `ch`, `times` over: a line too short to reach
 * the column is filled up to it, and one narrower than the block to its width where text follows.
 */
function writeBlock(cm: VimEditor, line: number, ch: number, block: string, times: number): void {
  const rows = block.split('\n')
  const width = Math.max(...rows.map((row) => row.length))
  rows.forEach((row, i) => {
    const at = line + i
    if (at > cm.lastLine()) cm.replaceRange('\n', { line: at - 1, ch: cm.getLine(at - 1).length })
    const { length } = cm.getLine(at)
    const full = row.padEnd(width)
    const words = full.repeat(times - 1) + (length > ch ? full : row)
    cm.replaceRange(' '.repeat(Math.max(0, ch - length)) + words, {
      line: at,
      ch: Math.min(ch, length),
    })
  })
  cm.setCursor(line, ch)
}

/** Whether a line reaches the column a block starts at: one that does not has no part in it. */
const reaches = (cm: Pick<VimEditor, 'getLine'>, line: number, ch: number) =>
  cm.getLine(line).length >= ch

/** The rows and the first column of the visual block. */
function blockOf({ sel }: { sel: { anchor: Place; head: Place } }) {
  return {
    first: Math.min(sel.anchor.line, sel.head.line),
    last: Math.max(sel.anchor.line, sel.head.line),
    left: Math.min(sel.anchor.ch, sel.head.ch),
  }
}
type Place = { line: number; ch: number }

/** `J` and `gJ` of a selection. The package's own joins no block, nor one line with the next. */
const join: VimAction = function (this: Record<string, VimAction>, cm, args, vim) {
  const { first, last } = blockOf(vim)
  ready!.Vim.exitVisualMode(cm, false)
  cm.setCursor(first, 0)
  this.joinLines!(cm, { ...args, repeat: last - first + 1 }, vim)
}

/** `2"ap`: the package forgets a count given before the register. One after it multiplies it. */
const setRegister: VimAction = (_cm, args, vim) => {
  const input = vim.inputState
  if (args.selectedCharacter !== undefined) input.registerName = args.selectedCharacter
  if (!args.repeatIsExplicit) return
  const own = input.getRepeat
  input.getRepeat = function () {
    return args.repeat! * (own.call(this) || 1)
  }
}

/**
 * `p` and `P` of a copied block, or over one. The package's own takes the block's letters for its
 * lines over a selection, and joins the blocks' ends for a count; and letters put over a block it
 * puts on the first row alone. The rest is the package's.
 */
const put: VimAction = function (this: Record<string, VimAction>, cm, args, vim) {
  const { Vim } = ready!
  const registers = Vim.getRegisterController()
  const register = registers.getRegister(args.registerName)
  if (!register.blockwise && !vim.visualBlock) return this.paste!(cm, args, vim)
  const { blockwise } = register
  const times = args.repeat ?? 1
  const over = vim.visualMode

  const write = (block: string) => {
    const now = cm.state.vim
    // A clipboard answers late: the selection it was asked for may have been given up.
    if (!now || now.visualMode !== over) return
    // As in Vim, `p` over a selection keeps what was there to put next, and `P` what was copied.
    const keep = (gone: string, lines: boolean, asBlock: boolean) => {
      if (args.after) registers.unnamedRegister.setText(gone, lines, asBlock)
    }
    if (!over) {
      const { line, ch } = cm.getCursor()
      writeBlock(
        cm,
        line,
        Math.min(cm.getLine(line).length, ch + (args.after ? 1 : 0)),
        block,
        times,
      )
      return
    }
    if (now.visualLine) {
      // Over whole lines it is lines of its own.
      const first = Math.min(now.sel.anchor.line, now.sel.head.line)
      const last = Math.max(now.sel.anchor.line, now.sel.head.line)
      const from = { line: first, ch: 0 }
      const to = { line: last, ch: cm.getLine(last).length }
      const gone = cm.getRange(from, to)
      Vim.exitVisualMode(cm, false)
      cm.replaceRange(Array<string>(times).fill(block).join('\n'), from, to)
      cm.setCursor(first, 0)
      keep(`${gone}\n`, true, false)
      return
    }
    const { visualBlock } = now
    const gone = cm.getSelection()
    if (visualBlock && !blockwise) {
      const { first, last, left } = blockOf(now)
      const rows = Array.from({ length: last - first + 1 }, (_, i) => first + i).filter((line) =>
        reaches(cm, line, left),
      )
      Vim.exitVisualMode(cm, false)
      cm.replaceSelections(cm.listSelections().map(() => ''))
      const lines = args.registerName === '+' ? block.endsWith('\n') : register.linewise
      const words = block.repeat(times)
      if (lines) {
        // Whole lines go under the block or over it, not into it.
        if (args.after)
          cm.replaceRange(`\n${words.replace(/\n$/, '')}`, {
            line: last,
            ch: cm.getLine(last).length,
          })
        else cm.replaceRange(words, { line: first, ch: 0 })
        cm.setCursor(args.after ? last + 1 : first, 0)
      } else if (words.includes('\n')) {
        cm.replaceRange(words, { line: first, ch: left })
        cm.setCursor(first, left)
      } else {
        for (const line of rows) cm.replaceRange(words, { line, ch: left })
        cm.setCursor(rows[0] ?? first, left + words.length - 1)
      }
      keep(gone, false, true)
      return
    }
    const selections = cm.listSelections()
    const { anchor, head } = selections[0]!
    const start = cm.indexFromPos(anchor) < cm.indexFromPos(head) ? anchor : head
    Vim.exitVisualMode(cm, false)
    cm.replaceSelections(selections.map(() => ''))
    writeBlock(cm, start.line, start.ch, block, times)
    keep(gone, false, visualBlock)
  }

  if (args.registerName !== '+') return write(register.toString())
  navigator.clipboard.readText().then(
    (block) =>
      cm.operation(() => {
        cm.curOp!.isVimOp = true
        write(block)
      }),
    // Refused: nothing is put, and nothing goes.
    () => {},
  )
}

/**
 * Esc out of a selection, once. The package moves the cursor there outside an operation of its
 * own, hears that as someone else's move, and leaves VISUAL a second time, forgetting for `gv`
 * whether it was lines or a block. Its Ctrl [ is inside one, and so is this.
 */
function escapeOnce(Vim: VimApi): void {
  const handle = Vim.handleKey.bind(Vim)
  Vim.handleKey = (cm, key, origin) => {
    if (key !== '<Esc>' || !cm.state.vim?.visualMode) return handle(cm, key, origin)
    return cm.operation(() => {
      cm.curOp!.isVimOp = true
      return handle(cm, key, origin)
    })
  }
}

/**
 * A visual block to its lines' ends (`D`, `C`), and typed into (`I`, `c`). The package takes a
 * block one column wide, or drawn leftwards, from its other side to the ends, and types on the
 * lines too short to be in the block.
 */
function squareBlocks(Vim: VimApi): void {
  const handle = Vim.handleKey.bind(Vim)
  Vim.handleKey = (cm, key, origin) => {
    const vim = cm.state.vim
    if (!vim?.visualBlock || !vim.visualMode || vim.inputState.keyBuffer.length > 0)
      return handle(cm, key, origin)
    const { left } = blockOf(vim)
    if (key === 'D' || key === 'C') {
      const { anchor, head } = vim.sel
      const [top, bottom] = anchor.line <= head.line ? [anchor, head] : [head, anchor]
      bottom.ch = Math.max(top.ch, bottom.ch, left + 1)
      top.ch = left
    }
    const done = handle(cm, key, origin)
    if (cm.state.vim?.insertMode && 'IcCs'.includes(key)) {
      const all = cm.listSelections()
      const typed = all.filter(({ head }) => reaches(cm, head.line, left))
      if (typed.length > 0 && typed.length < all.length) cm.setSelections(typed, 0)
    }
    return done
  }
}

/**
 * Vim's scrolling is of the box round the editor. The package takes the editor for its own
 * scroller, but here it is as tall as its text: half of that is half the note, not half the window.
 */
export function scrollsPage(cm: InstanceType<VimModule['CodeMirror']>, view: EditorView): void {
  const own = { info: cm.getScrollInfo.bind(cm), by: cm.findPosV.bind(cm) }
  const tall = () => {
    const { top, bottom } = sightOf(view)
    return Math.max(0, bottom - top)
  }
  cm.getScrollInfo = () => ({
    ...own.info(),
    // Where the window's top is in the text, as the package counts places in it.
    top: sightOf(view).top - view.contentDOM.getBoundingClientRect().top,
    clientHeight: tall(),
  })
  cm.scrollTo = (_x, y) => {
    if (y != null) scrollerOf(view.dom)?.scrollBy({ top: y - cm.getScrollInfo().top })
  }
  cm.findPosV = (start, amount, unit, goal) => {
    if (unit !== 'page') return own.by(start, amount, unit, goal)
    // Two lines of the last page stay in sight, as in vim.
    const page = Math.max(view.defaultLineHeight, tall() - 2 * view.defaultLineHeight)
    let at = EditorSelection.cursor(cm.indexFromPos(start))
    for (let i = 0; i < Math.round(Math.abs(amount)); i++)
      at = view.moveVertically(at, amount > 0, page)
    return cm.posFromIndex(at.head)
  }
}

/** What vim of an editor is doing, if it has vim. */
function vimOf(view: EditorView) {
  return ready?.getCM(view)?.state.vim ?? null
}

/**
 * Where the cursor is in the editor with the focus, as the status bar writes it, with vim's mode
 * when it has vim's keys, and whether it shows the source.
 */
export type EditorMode = {
  mode: 'NORMAL' | 'INSERT' | 'VISUAL' | 'V-LINE' | 'V-BLOCK' | 'REPLACE' | null
  line: number
  column: number
  /** The lines the selection takes, a block's from its first to its last. */
  lines: number
  source: boolean
}

let shown: EditorMode | null = null
/** The editor that has the focus. */
let focused: EditorView | null = null
const heard = new Set<() => void>()
const tell = () => heard.forEach((h) => h())

/** Said by an editor as its cursor or vim's mode moves, and as it takes or loses the focus. */
export function reportMode(view: EditorView, hasFocus: boolean): void {
  if (!hasFocus) {
    // This editor let go of the focus: the bar says nothing for it.
    if (focused === view) {
      focused = null
      if (shown) {
        shown = null
        tell()
      }
    }
    return
  }
  focused = view
  const { main: sel, ranges } = view.state.selection
  const line = view.state.doc.lineAt(sel.head)
  const vim = vimOf(view)
  const next: EditorMode = {
    mode: !vim
      ? null
      : vim.insertMode
        ? 'INSERT'
        : vim.visualMode
          ? vim.visualLine
            ? 'V-LINE'
            : vim.visualBlock
              ? 'V-BLOCK'
              : 'VISUAL'
          : vim.mode === 'replace'
            ? 'REPLACE'
            : 'NORMAL',
    line: line.number,
    column: sel.head - line.from + 1,
    lines:
      view.state.doc.lineAt(ranges.at(-1)!.to).number -
      view.state.doc.lineAt(ranges[0]!.from).number +
      1,
    source: view.dom.classList.contains('cm-src'),
  }
  if (JSON.stringify(next) !== JSON.stringify(shown)) {
    shown = next
    tell()
  }
}

/** The mode of the editor with the focus, for the status bar; null when none has it. */
export function useEditorMode(): EditorMode | null {
  return useSyncExternalStore(
    (h) => {
      heard.add(h)
      return () => heard.delete(h)
    },
    () => shown,
  )
}

/**
 * Whether Esc is vim's own just now: out of INSERT or VISUAL, or a command half typed. Then it goes
 * back to NORMAL and nothing closes; in NORMAL, with nothing typed, it is the page's. A layer that
 * hears Esc before the editor does (a dialog) asks this first.
 */
export function vimHoldsEscape(view: EditorView | null = focused): boolean {
  const vim = view && vimOf(view)
  if (!vim) return false
  const { keyBuffer, operator, prefixRepeat, motionRepeat, registerName } = vim.inputState
  const pending =
    keyBuffer.length > 0 ||
    prefixRepeat.length > 0 ||
    motionRepeat.length > 0 ||
    Boolean(operator) ||
    registerName !== undefined
  return vim.insertMode || vim.visualMode || pending
}

/** Whether vim is in NORMAL with nothing half typed: a j or a k is a plain step. */
export function vimAtRest(view: EditorView): boolean {
  const vim = vimOf(view)
  return Boolean(vim) && !vimHoldsEscape(view)
}

/**
 * The visual block's two corners as text is put in from outside, each at `place` of where it was:
 * vim reads a selection it did not make as one range, and would act on the last line alone. Called
 * before the change; what it returns, after.
 */
export function holdBlock(view: EditorView, place: (at: number) => number): () => void {
  const cm = ready?.getCM(view)
  const vim = cm?.state.vim
  if (!cm || !vim?.visualBlock) return () => {}
  const anchor = place(cm.indexFromPos(vim.sel.anchor))
  const head = place(cm.indexFromPos(vim.sel.head))
  return () => {
    vim.sel = { anchor: cm.posFromIndex(anchor), head: cm.posFromIndex(head) }
  }
}

/** Vim's own Esc, as if pressed in the editor: out of INSERT or VISUAL, or a command dropped. */
export function vimEscape(view: EditorView): void {
  const cm = ready?.getCM(view)
  if (cm && ready) ready.Vim.multiSelectHandleKey(cm, '<Esc>', 'user')
}
