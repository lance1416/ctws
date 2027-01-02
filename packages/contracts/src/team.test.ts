import { describe, expect, it } from 'vitest'
import { createTeamBody, teamName, updateTeamBody } from './team'

describe('the name of a team', () => {
  it('is kept without the space around it', () => {
    expect(teamName.parse('  Marsh Lane ')).toBe('Marsh Lane')
  })

  it('has 1 to 60 characters, the space around it not counted', () => {
    const takes = (name: string) => teamName.safeParse(name).success
    expect(
      ['', '   ', 'a', 'a'.repeat(60), ` ${'a'.repeat(60)} `, 'a'.repeat(61)].map(takes),
    ).toEqual([false, false, true, true, true, false])
  })
})

describe('the body of a team', () => {
  const team = { name: 'Marsh Lane', color: 'teal' }

  it('needs a name and one of the colours', () => {
    const takes = (body: object) => createTeamBody.safeParse(body).success
    expect(takes(team)).toBe(true)
    expect(
      [{ name: 'Marsh Lane' }, { color: 'teal' }, { ...team, color: 'mauve' }].map(takes),
    ).toEqual([false, false, false])
  })

  it('takes the name of who makes it, of 1 to 200 letters', () => {
    const takes = (yourName: string) => createTeamBody.safeParse({ ...team, yourName }).success
    expect([' ', 'O', 'O'.repeat(200), 'O'.repeat(201)].map(takes)).toEqual([
      false,
      true,
      true,
      false,
    ])
  })

  it('may change the name or the colour alone', () => {
    expect(updateTeamBody.parse({ name: ' Mill ' })).toEqual({ name: 'Mill' })
    expect(updateTeamBody.parse({ color: 'red' })).toEqual({ color: 'red' })
  })
})
