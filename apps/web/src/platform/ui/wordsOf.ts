import { isValidElement, type ReactNode } from 'react'

/**
 * What a line says, read off its elements without drawing them, for tests: a label or a project is
 * said by its `name`, as a screen reader hears it.
 */
export function wordsOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(wordsOf).join('')
  if (!isValidElement(node)) return ''
  const props = node.props as { name?: string; children?: ReactNode }
  return props.name ?? wordsOf(props.children)
}
