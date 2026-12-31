import { backWords } from '../../../shell/deletions'
import { type Goes, goesWords } from '../../../shell/links'

/**
 * What the next one of a series is made with: a copy of the web links and the connections, never
 * of the reminder. Only the kinds this task has are said.
 */
function copiedWords(goes: Goes): string {
  if (goes === 'uncounted') return ''
  const { savedLinks, connections, reminders } = goes
  if (savedLinks + connections === 0) return ''
  const kinds = [
    savedLinks > 0 ? (savedLinks === 1 ? 'web link' : 'web links') : '',
    connections > 0 ? (connections === 1 ? 'connection' : 'connections') : '',
  ]
    .filter(Boolean)
    .join(' and ')
  // "them" would take in the reminder, which is named just before.
  const what = reminders > 0 ? `the ${kinds}` : savedLinks + connections === 1 ? 'it' : 'them'
  return ` With “Delete this one”, a copy of ${what} goes to the next one.`
}

/**
 * The question of a task's delete. `under` is how many subtasks go too, -1 where they could not be
 * counted. A repeating task has none; `nextFollows` where deleting this one alone makes the next.
 */
export function deleteQuestion(
  title: string,
  goes: Goes,
  under: number,
  series: { said: string; nextFollows: boolean } | null,
): string {
  const taken = goesWords(goes, under > 0 ? { on: 'it and its subtasks' } : {})
  if (series) {
    const copied = series.nextFollows ? copiedWords(goes) : ''
    return `Delete “${title}”? It repeats ${series.said}.${taken}${copied} Delete this one, or stop the series too? ${backWords('task')}`
  }
  const subtasks = under === 1 ? 'its subtask' : `its ${under} subtasks`
  const what = under < 0 ? ' and all its subtasks' : under === 0 ? '' : ` and ${subtasks}`
  return `Delete “${title}”${what}?${taken} ${backWords('task')}`
}
