import { headingWords } from '../../../platform/editor/headingWords'

/** The headings of a note, as their words read, for the little contents in its block's head. */
export function headingsOf(body: string): string[] {
  return body
    .split('\n')
    .flatMap((line) => {
      const m = /^#{1,3}\s+(.+?)\s*#*\s*$/.exec(line)
      return m ? [headingWords(m[1]!)] : []
    })
    .filter((words) => words !== '')
    .slice(0, 6)
}
