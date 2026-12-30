import { describe, expect, it } from 'vitest'
import { asOne, reminderLeftOut } from './asOne'

const none = { type: null, website: null, city: null, cityKey: null, note: null }
const kept = {
  type: 'Company',
  website: 'https://example.com',
  city: 'Leeds',
  cityKey: 'Leeds|England|GB',
  note: 'Pays late.',
}

describe('two organisations as one', () => {
  it('take from the one that goes what the one that stays has not', () => {
    expect(asOne(none, kept)).toEqual(kept)
    expect(asOne(kept, none)).toEqual(kept)
    expect(asOne({ ...kept, note: null }, kept)).toEqual(kept)
  })

  it('keep both notes, and in them a type, a website and a city that differ', () => {
    const gone = {
      type: 'Bank',
      website: 'https://old.example.com',
      city: 'York',
      cityKey: 'York|England|GB',
      note: 'Door code is with Ana.\n',
    }
    expect(asOne(kept, gone)).toEqual({
      ...kept,
      note: 'Pays late.\n\nDoor code is with Ana.\n\nAlso: Bank\n\nAlso: https://old.example.com\n\nAlso in York',
    })
  })

  it('say nothing twice', () => {
    const same = {
      ...kept,
      type: 'company',
      website: 'http://www.Example.com/',
      city: 'leeds',
      cityKey: null,
    }
    expect(asOne(kept, same)).toEqual(kept)
    expect(asOne({ ...kept, cityKey: null }, kept)).toEqual(kept)
  })

  it('tell two cities of one name apart', () => {
    const cambridge = (region: string) => ({
      ...none,
      city: 'Cambridge',
      cityKey: `Cambridge|${region}`,
    })
    const one = asOne(cambridge('England|GB'), cambridge('Massachusetts|US'))
    expect(one).toMatchObject({
      cityKey: 'Cambridge|England|GB',
      note: 'Also in Cambridge, Massachusetts, US',
    })
    // The key of another city is never put on the one that stays.
    expect(asOne({ ...none, city: 'Leeds' }, cambridge('England|GB')).cityKey).toBeNull()
  })
})

describe('of two reminders', () => {
  const on = (onDay: string, why: string | null = null) => ({ onDay, why })

  it('the later is said, whichever side it was on', () => {
    const [soon, late] = [on('2027-03-02'), on('2027-04-05', 'Ask for the invoice')]
    const words = 'Also: a reminder on 5 Apr 2027, Ask for the invoice'
    expect(reminderLeftOut(soon, late)).toBe(words)
    expect(reminderLeftOut(late, soon)).toBe(words)
    expect(asOne(none, none, words).note).toBe(words)
  })

  it('nothing is said where nothing is left out', () => {
    expect(reminderLeftOut(on('2027-03-02'), null)).toBeNull()
    expect(reminderLeftOut(on('2027-03-02', 'Call'), on('2027-03-02', 'Call'))).toBeNull()
    // Its line goes to the one that has none.
    expect(reminderLeftOut(on('2027-03-02'), on('2027-03-02', 'Call'))).toBeNull()
    expect(reminderLeftOut(on('2027-03-02', 'Call'), on('2027-03-02', 'Write'))).toBe(
      'Also: a reminder on 2 Mar 2027, Write',
    )
  })
})
