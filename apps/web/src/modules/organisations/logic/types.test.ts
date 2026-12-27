import { describe, expect, it } from 'vitest'
import { byFile, fileLetter, OTHER, pluralType, typeInSentence } from './types'

describe('pluralType', () => {
  it('says a type for several, as the filters do', () => {
    expect(pluralType('Law firm')).toBe('Law firms')
    expect(pluralType('Company')).toBe('Companies')
    expect(pluralType('Charity')).toBe('Charities')
    expect(pluralType('Agency')).toBe('Agencies')
    expect(pluralType('Business')).toBe('Businesses')
    expect(pluralType('Day')).toBe('Days')
  })
})

describe('fileLetter', () => {
  it('files a name under its first letter, and anything else under #', () => {
    expect(fileLetter('harbour & Lane')).toBe('H')
    expect(fileLetter(' Stripe')).toBe('S')
    expect(fileLetter('腾讯')).toBe('#')
    expect(fileLetter('3M')).toBe('#')
  })
})

describe('byFile', () => {
  it('files A to Z whatever the case, and names with no such letter last', () => {
    const names = ['腾讯', 'stripe', '3M', 'Éclair', 'Acme', 'Zed', 'acorn', '阿里巴巴', 'Stark']
    const filed = names.map((name) => ({ name })).sort(byFile)
    expect(filed.map((o) => o.name).slice(0, 5)).toEqual([
      'Acme',
      'acorn',
      'Stark',
      'stripe',
      'Zed',
    ])
    expect(filed.map((o) => fileLetter(o.name)).slice(5)).toEqual(['#', '#', '#', '#'])
  })
})

describe('typeInSentence', () => {
  it('says a type in the middle of a sentence', () => {
    expect(typeInSentence('Law firm')).toBe('law firms')
    expect(typeInSentence('NGO')).toBe('NGOs')
    expect(typeInSentence(OTHER)).toBe('other organisations')
    expect(typeInSentence(null)).toBe('organisations')
  })
})
