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
    expect(fileLetter('Éclair')).toBe('E')
    expect(fileLetter('ångström')).toBe('A')
    expect(fileLetter('腾讯')).toBe('#')
    expect(fileLetter('3M')).toBe('#')
  })
})

describe('byFile', () => {
  it('files A to Z whatever the case or the accent, and names with no such letter last', () => {
    const names = ['stripe', '3M', 'Éclair', 'Acme', 'Zed', 'Echo', 'acorn', 'Ångström', 'Stark']
    const filed = names.map((name) => ({ name })).sort(byFile)
    expect(filed.map((o) => o.name)).toEqual([
      'Acme',
      'acorn',
      'Ångström',
      'Echo',
      'Éclair',
      'Stark',
      'stripe',
      'Zed',
      '3M',
    ])
  })

  it('has Chinese names in pinyin order', () => {
    // Āli, Hǎi, Téng, Zhōng; by code point 中 is first.
    const filed = ['中信', '腾讯', '海底捞', '阿里巴巴'].map((name) => ({ name })).sort(byFile)
    expect(filed.map((o) => o.name)).toEqual(['阿里巴巴', '海底捞', '腾讯', '中信'])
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
