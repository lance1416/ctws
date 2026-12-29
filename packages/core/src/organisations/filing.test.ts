import { describe, expect, it } from 'vitest'
import { filing } from './filing'

const letters = (names: string[]) => names.map((n) => filing(n).sortKey).join('')

describe('filing', () => {
  it('files a Latin name by its first letter, whatever its case or accent', () => {
    expect(letters(['harbour & Lane', ' Stripe', 'Éclair', 'ångström'])).toBe('HSEA')
    expect(filing('Éclair').sortName).toBe('Éclair')
  })

  it('files a letter with a stroke, a joined one and a wide one under its plain letter', () => {
    expect(letters(['Ørsted', 'Łódź Works', 'Đà Nẵng', 'Æon', 'Œuvre', 'ßeta', 'Þing'])).toBe(
      'OLDAOST',
    )
    expect(letters(['Ａcme', 'ｚeta'])).toBe('AZ')
  })

  it('files a Chinese name by its pinyin', () => {
    expect(letters(['阿里巴巴', '腾讯', '中信'])).toBe('ATZ')
    expect(filing('中信').sortName).toBe('zhong xin')
  })

  it('reads a character as its name does, and not as a surname', () => {
    expect(letters(['重庆银行', '单县医院', '厦门航空', '重型机械'])).toBe('CDXZ')
    expect(filing('重庆银行').sortName).toBe('chong qing yin hang')
  })

  it('files digits and other scripts under #', () => {
    expect(letters(['3M', 'Ωmega', 'ソニー', '삼성', '&Co', ''])).toBe('######')
  })
})
