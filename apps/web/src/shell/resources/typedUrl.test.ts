import { describe, expect, it } from 'vitest'
import { hostPath } from './api'
import { typedUrl } from './ResourceForm'

describe('typedUrl', () => {
  it('takes an address without its scheme as https', () => {
    expect(typedUrl(' github.com/acme/atlas ')).toBe('https://github.com/acme/atlas')
    expect(typedUrl('//example.com')).toBe('https://example.com')
    expect(typedUrl('localhost:3000/x')).toBe('https://localhost:3000/x')
    expect(typedUrl('http://10.0.0.5/')).toBe('http://10.0.0.5/')
  })

  it('takes no other scheme, and nothing that is not a host', () => {
    expect(typedUrl('javascript:alert(1)')).toBeNull()
    expect(typedUrl('mailto:a@b.c')).toBeNull()
    expect(typedUrl('ftp://example.com')).toBeNull()
    expect(typedUrl('git')).toBeNull()
    expect(typedUrl('   ')).toBeNull()
  })
})

describe('hostPath', () => {
  it('says the host and the path, without scheme, www, query or a last slash', () => {
    expect(hostPath('https://www.github.com/acme/atlas/?tab=1#x')).toBe('github.com/acme/atlas')
    expect(hostPath('https://status.acme.dev/')).toBe('status.acme.dev')
  })
})
