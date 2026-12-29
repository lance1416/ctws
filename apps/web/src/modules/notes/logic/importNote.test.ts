import { describe, expect, it } from 'vitest'
import { alreadyThere, importedLine, isMarkdownFile, noteFromFile } from './importNote'

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

describe('a .md file as a note', () => {
  it('keeps the text as it is, a leading heading included, and takes the name as the title', () => {
    const body = '# Ideas\r\n\r\n- one\n- two\n'
    expect(noteFromFile('Ideas.md', bytes(body))).toEqual({ ok: true, title: 'Ideas', body })
  })

  it('takes .markdown too, in any case, and nothing else', () => {
    expect(isMarkdownFile('Plan.MD')).toBe(true)
    expect(isMarkdownFile('Plan.markdown')).toBe(true)
    expect(isMarkdownFile('Plan.txt')).toBe(false)
    expect(noteFromFile('Photo.png', bytes('x'))).toEqual({
      ok: false,
      why: 'Photo.png isn’t a .md file.',
    })
  })

  it('refuses bytes that are not UTF-8, saying what to do', () => {
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]).buffer
    expect(noteFromFile('Ideas.md', latin1)).toEqual({
      ok: false,
      why: 'Ideas.md isn’t UTF-8 text. Save it as UTF-8 and import it again.',
    })
  })

  it('refuses a file that isn’t text, though its bytes read as it', () => {
    expect(noteFromFile('Bad.md', bytes('a\0b'))).toEqual({
      ok: false,
      why: 'Bad.md isn’t text, so it can’t be a note.',
    })
  })

  it('refuses a body past the limit, and takes one exactly at it', () => {
    expect(noteFromFile('Long.md', bytes('a'.repeat(100_001)))).toEqual({
      ok: false,
      why: 'Long.md is longer than a note can hold (100,000 characters).',
    })
    expect(noteFromFile('Long.md', bytes('a'.repeat(100_000))).ok).toBe(true)
  })

  it('cuts a long name to 500 characters, never inside one', () => {
    const imported = noteFromFile(`${'面'.repeat(499)}😀😀.md`, bytes('x'))
    expect(imported.ok && Array.from(imported.title!)).toHaveLength(500)
    expect(imported.ok && imported.title!.endsWith('😀')).toBe(true)
  })

  it('leaves a file named only .md untitled', () => {
    expect(noteFromFile('.md', bytes('x'))).toEqual({ ok: true, title: null, body: 'x' })
  })
})

describe('a file against the notes there are', () => {
  const notes = [
    { title: 'Ideas', body: 'one' },
    { title: 'Ideas', body: 'two' },
    { title: null, body: 'loose' },
  ]
  it('knows one of the same name and text, one of the same name only, and a new one', () => {
    expect(alreadyThere({ title: 'Ideas', body: 'two' }, notes)).toBe('same')
    expect(alreadyThere({ title: 'Ideas', body: 'three' }, notes)).toBe('named')
    expect(alreadyThere({ title: 'Plans', body: 'one' }, notes)).toBeNull()
  })

  it('takes no name for no name in common', () => {
    expect(alreadyThere({ title: null, body: 'other' }, notes)).toBeNull()
    expect(alreadyThere({ title: null, body: 'loose' }, notes)).toBe('same')
  })
})

describe('the line once they are in', () => {
  it('says how many and where', () => {
    expect(importedLine(3, 'Reading notes')).toBe('3 notes imported into Reading notes')
    expect(importedLine(1, null)).toBe('1 note imported into Not in a folder')
    expect(importedLine(0, null)).toBe('No notes imported')
  })
})
