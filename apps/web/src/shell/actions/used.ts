import { spaceKey } from '../../platform/http/space'

/** Per account and workspace: two people sharing a browser each have their own. */
const keyFor = (userId: string) => spaceKey(`ctws.actions.${userId}`)
/** More than are shown: those that cannot be done where one is are passed over. */
const KEEP = 20

/** The actions run lately from search, by id, the last one first. */
export function actionsUsed(userId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(keyFor(userId)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function recordAction(userId: string, id: string): void {
  const used = [id, ...actionsUsed(userId).filter((was) => was !== id)].slice(0, KEEP)
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(used))
  } catch {
    // With site data blocked they simply stop being remembered.
  }
}
