import { TURNING } from '@ctws/contracts'

/**
 * A downloaded note's file name: what it is called, without what a file system forbids,
 * then `.md`. Chinese and spaces stay: they are the name.
 */
export function fileNameOf(title: string): string {
  const name = title
    .replace(TURNING, '')
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim()
  return `${name || 'Note'}.md`
}
