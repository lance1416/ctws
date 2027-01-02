import { describe, expect, it, vi } from 'vitest'
import { LineWriter } from './lineWriter'

/** A server that answers when told to, and the page's field on it. */
function setUp(line: string | null = null) {
  const server = { line }
  const sent: (string | null)[] = []
  const saves: string[] = []
  const waiting: ((lands: boolean) => void)[] = []
  const retries: (() => void)[] = []
  const host = {
    line: () => server.line,
    send: (next: string | null, signal: AbortSignal, save: string) => {
      sent.push(next)
      saves.push(save)
      return new Promise<void>((done, fail) => {
        signal.addEventListener('abort', () => fail(new Error('aborted')))
        waiting.push((lands) => {
          if (!lands) return fail(new Error('refused'))
          server.line = next
          done()
        })
      })
    },
    failed: (_: unknown, retry: () => void) => void retries.push(retry),
  }
  const writer = new LineWriter(host)
  const hide = writer.show(host)
  const answer = async (lands: boolean) => {
    await vi.waitFor(() => expect(waiting).not.toHaveLength(0))
    waiting.shift()!(lands)
    await new Promise((done) => setTimeout(done))
  }
  const write = (words: string) => writer.write(words)
  return { writer, server, sent, saves, retries, hide, answer, write }
}

describe('a line’s writer', () => {
  it('left while a second try is on its way, tries once more when that fails', async () => {
    const t = setUp()
    t.write('One')
    t.writer.save()
    await t.answer(false)
    expect(t.writer.state).toMatchObject({ typed: 'One', error: new Error('refused') })
    t.writer.save()
    t.writer.save()
    await t.answer(false)
    expect(t.sent).toEqual(['One', 'One', 'One'])
    await t.answer(false)
    // Not for ever: it says so, and waits to be asked.
    expect(t.sent).toHaveLength(3)
    expect(t.writer.state).toMatchObject({ typed: 'One', sending: null })
    expect(t.writer.state.error).not.toBeNull()
  })

  it('sends the words written meanwhile after the answer, when asked to save them', async () => {
    const t = setUp()
    t.write('One')
    t.writer.save()
    t.write('One two')
    t.writer.save()
    expect(t.sent).toEqual(['One'])
    await t.answer(true)
    expect(t.writer.state.typed).toBe('One two')
    await t.answer(true)
    expect(t.server.line).toBe('One two')
    expect(t.writer.state).toEqual({ typed: null, sending: null, error: null })
  })

  it('stays open with words still being written when the first are saved', async () => {
    const t = setUp()
    t.write('One')
    t.writer.save()
    t.write('One tw')
    await t.answer(true)
    expect(t.sent).toEqual(['One'])
    expect(t.writer.state).toEqual({ typed: 'One tw', sending: null, error: null })
  })

  it('let go, says when the save on its way fails; a newer line is not written over', async () => {
    const t = setUp('Was')
    t.write('One')
    t.writer.save()
    t.writer.drop()
    await t.answer(false)
    expect(t.retries).toHaveLength(1)
    t.write('Two')
    t.writer.save()
    await t.answer(true)
    t.retries[0]!()
    expect(t.sent).toEqual(['One', 'Two'])
  })

  it('off the page, sends what was being typed, and a failure can be tried again', async () => {
    const t = setUp()
    t.write('One')
    t.hide()
    expect(t.sent).toEqual(['One'])
    await t.answer(false)
    t.retries[0]!()
    await t.answer(true)
    expect(t.server.line).toBe('One')
  })

  it('put back to what it was after a save with no answer, is sent all the same', async () => {
    const t = setUp('Was')
    t.write('One')
    t.writer.save()
    await t.answer(false)
    t.write('Was')
    t.writer.save()
    expect(t.sent).toEqual(['One', 'Was'])
    await t.answer(true)
    expect(t.writer.state.typed).toBeNull()
  })

  it('as the page goes, sends the last words without waiting for the first', () => {
    const t = setUp()
    t.write('One')
    t.writer.save()
    t.writer.leave()
    expect(t.sent).toEqual(['One'])
    t.write('One two')
    t.writer.leave()
    expect(t.sent).toEqual(['One', 'One two'])
  })

  it('numbers its saves as they are made, the one as the page goes too', async () => {
    const t = setUp()
    t.write('One')
    t.writer.save()
    t.write('One two')
    t.writer.leave()
    await t.answer(false)
    await t.answer(true)
    await t.answer(true)
    expect(t.sent).toEqual(['One', 'One two', 'One two'])
    const [editors, numbers] = [0, 1].map((i) => t.saves.map((s) => s.split(':')[i]!))
    expect(new Set(editors).size).toBe(1)
    expect(numbers).toEqual(['1', '2', '3'])
    const other = setUp()
    other.write('One')
    other.writer.save()
    expect(other.saves[0]!.split(':')[0]).not.toBe(editors![0])
  })

  it('would lose its words when their save failed or offline, not when one is on its way', async () => {
    const t = setUp('Was')
    const lost = () => [t.writer.wouldLose(false), t.writer.wouldLose(true)]
    expect(lost()).toEqual([false, false])
    // Opened, and nothing written yet.
    t.write('Was')
    expect(lost()).toEqual([false, false])
    t.write('One')
    expect(lost()).toEqual([false, true])
    t.writer.save()
    expect(lost()).toEqual([false, true])
    await t.answer(false)
    expect(lost()).toEqual([true, true])
    t.writer.save()
    await t.answer(true)
    expect(lost()).toEqual([false, false])
  })

  it('finishes once its save is answered, or not in time, and says whether all is saved', async () => {
    const t = setUp()
    expect(await t.writer.finish(1000)).toBe(true)
    t.write('One')
    const refused = t.writer.finish(1000)
    await t.answer(false)
    expect(await refused).toBe(false)
    const saved = t.writer.finish(1000)
    await t.answer(true)
    expect(await saved).toBe(true)
    t.write('Two')
    expect(await t.writer.finish(1)).toBe(false)
    expect(t.writer.state.typed).toBe('Two')
  })

  it('forgotten, sends nothing more, and says nothing of a save on its way', async () => {
    const t = setUp()
    t.write('One')
    t.writer.save()
    t.write('One two')
    t.writer.save()
    t.writer.forget()
    t.hide()
    await t.answer(false)
    expect(t.sent).toEqual(['One'])
    expect(t.retries).toEqual([])
    expect(t.writer.state).toEqual({ typed: null, sending: null, error: null })
    expect(t.writer.wouldLose(true)).toBe(false)
  })

  it('has unsaved words until the server has them', async () => {
    const t = setUp('One')
    expect(t.writer.unsaved()).toBeNull()
    t.write('One')
    expect(t.writer.unsaved()).toBeNull()
    t.write('One two')
    t.writer.save()
    expect(t.writer.unsaved()).toBe('One two')
    await t.answer(false)
    expect(t.writer.unsaved()).toBe('One two')
    t.writer.save()
    await t.answer(true)
    expect(t.writer.unsaved()).toBeNull()
  })
})
