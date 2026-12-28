import { describe, expect, it } from 'vitest'
import { byFile, OTHER, pluralType, typeInSentence } from './types'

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

/** `letter name`, with what it is ordered by where that is not the name. */
const file = (said: string, sortName?: string) => {
  const name = said.slice(2)
  return { name, sortKey: said.charAt(0), sortName: sortName ?? name }
}

describe('byFile', () => {
  it('files A to Z whatever the case or the accent, and those under # last', () => {
    const names = ['S stripe', '# 3M', 'E Éclair', 'A Acme', 'E Echo', 'A acorn', 'S Stark']
    expect(
      names
        .map((n) => file(n))
        .sort(byFile)
        .map((o) => o.name),
    ).toEqual(['Acme', 'acorn', 'Echo', 'Éclair', 'Stark', 'stripe', '3M'])
  })

  it('has the Chinese names of a letter first, by their pinyin', () => {
    const filed = [
      file('C Chubb'),
      file('C 重庆银行', 'chong qing yin hang'),
      file('Z 中信', 'zhong xin'),
      file('C 长城汽车', 'chang cheng qi che'),
      file('A Acme'),
      file('A 阿里巴巴', 'a li ba ba'),
    ].sort(byFile)
    expect(filed.map((o) => o.name)).toEqual([
      '阿里巴巴',
      'Acme',
      '长城汽车',
      '重庆银行',
      'Chubb',
      '中信',
    ])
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
