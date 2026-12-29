/** The title the page came with: the front page's, and any page's that says nothing of itself. */
const base = typeof document === 'undefined' ? '' : document.title

/** Names the page in the browser's title, before the app's own name; gives back what undoes it. */
export function setPageTitle(page: string): () => void {
  document.title = `${page}, CTWS`
  return () => {
    document.title = base
  }
}
