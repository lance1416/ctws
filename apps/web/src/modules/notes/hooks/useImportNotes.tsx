import type { NoteFolderResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { refusalText } from '../../../platform/http/retry'
import { Toast } from '../../../platform/ui/Toast'
import { createNote, noteKeys, notesQuery } from '../api'
import { NOTES_ID } from '../logic/id'
import { alreadyThere, importedLine, isMarkdownFile, noteFromFile } from '../logic/importNote'

/** What `accept` offers in the file picker; .md has no type browsers agree on. */
export const MARKDOWN_ACCEPT = '.md,.markdown,text/markdown'

/**
 * Imports .md files as notes, each unchanged and named by its file, into `folder` or none. One
 * file in opens it; several stay where they were and say how many went in. Those that could not
 * be are listed under that line with why, and the rest go in anyway. A file that is a note already,
 * its name and its text, is not made a second one; one that shares only the name is, and both say so.
 */
export function useImportNotes(): {
  importFiles: (files: readonly File[], folder: NoteFolderResponse | null) => Promise<void>
  said: ReactNode
} {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [toast, setToast] = useState<{ line: string; lines: string[] } | null>(null)

  const importFiles = async (files: readonly File[], folder: NoteFolderResponse | null) => {
    if (files.length === 0) return
    if (!files.some((f) => isMarkdownFile(f.name))) {
      setToast({ line: 'Only .md files', lines: [] })
      return
    }
    const made: string[] = []
    const lines: string[] = []
    // Unread, the notes there are stop nothing: the files go in as they are.
    const there: { title: string | null; body: string }[] = await qc
      .fetchQuery(notesQuery())
      .then((notes) => [...notes])
      .catch(() => [])
    // One at a time, so the notes come in the order the files were picked.
    for (const file of files) {
      const note = noteFromFile(file.name, await file.arrayBuffer())
      if (!note.ok) {
        lines.push(note.why)
        continue
      }
      const known = alreadyThere(note, there)
      if (known === 'same') {
        lines.push(`${file.name} is already a note, with the same text.`)
        continue
      }
      try {
        const saved = await createNote({
          title: note.title,
          body: note.body,
          folderId: folder?.id ?? null,
        })
        made.push(saved.id)
        there.push(note)
        if (known === 'named')
          lines.push(
            `${file.name} has the name of another note, and different text. Both are kept.`,
          )
      } catch (e) {
        lines.push(`${file.name} couldn’t be saved. ${refusalText(e) ?? 'Try again.'}`)
      }
    }
    if (made.length > 0) {
      await Promise.all([
        qc.invalidateQueries({ queryKey: noteKeys.list }),
        qc.invalidateQueries({ queryKey: noteKeys.folders }),
      ])
    }
    if (made.length === 1 && lines.length === 0) {
      navigate(`/${NOTES_ID}/${made[0]}`)
      return
    }
    setToast({ line: importedLine(made.length, folder?.name ?? null), lines })
  }

  const said = toast && (
    <Toast lines={toast.lines} onGone={() => setToast(null)}>
      {toast.line}
    </Toast>
  )
  return { importFiles, said }
}

/** The files a drag carries, if it carries any: a note dragged in the sidebar carries none. */
export const carriesFiles = (e: { dataTransfer: DataTransfer | null }): boolean =>
  e.dataTransfer?.types.includes('Files') ?? false
