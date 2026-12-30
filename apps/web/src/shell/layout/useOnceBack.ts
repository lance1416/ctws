import { useEffect, useRef } from 'react'

/** Between two looks at whether the server answers yet. */
const LOOKS_MS = 2000

/** While `waits`, asks again and again whether the server answers; `back` once, when it does. */
export function useOnceBack(
  waits: boolean,
  answers: (signal: AbortSignal) => Promise<boolean>,
  back: () => void,
) {
  const now = useRef({ answers, back })
  useEffect(() => {
    now.current = { answers, back }
  })
  useEffect(() => {
    if (!waits) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const gone = new AbortController()
    const look = async () => {
      const ok = await now.current.answers(gone.signal).catch(() => false)
      if (gone.signal.aborted) return
      if (ok) now.current.back()
      else timer = setTimeout(() => void look(), LOOKS_MS)
    }
    void look()
    return () => {
      gone.abort()
      clearTimeout(timer)
    }
  }, [waits])
}
