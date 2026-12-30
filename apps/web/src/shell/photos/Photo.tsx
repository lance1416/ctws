import { PHOTO_MAX_BYTES, type UndoToken } from '@ctws/contracts'
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import Cropper, { type Area } from 'react-easy-crop'
import { refusalText } from '../../platform/http/retry'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { Modal } from '../../platform/ui/Modal'
import { useUndo } from '../../platform/ui/undo'

/** Where a photo is cut, in the upright picture's own pixels. */
export type Crop = { x: number; y: number; size: number }

/** How a photo is set, taken off and put back: the account's own, or one of its people's. */
export type PhotoWrites = {
  set: (file: File, crop: Crop) => Promise<unknown>
  remove: () => Promise<{ undoToken: UndoToken }>
  restore: (undoToken: UndoToken) => Promise<unknown>
}

const KINDS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const NOT_A_PHOTO = 'That file isn’t a JPEG, PNG, WebP or GIF image.'
export const PHOTOS_OFF = 'Photos need file storage, which this server doesn’t have set up.'

/** What is wrong with a file before it is sent, or null. */
async function photoProblem(file: File): Promise<string | null> {
  if (!KINDS.includes(file.type)) return NOT_A_PHOTO
  if (file.size > PHOTO_MAX_BYTES) return 'Photos can be up to 10 MB.'
  return (await canBeShown(file)) ? null : 'That photo can’t be read. Choose another.'
}

/** Whether the browser can read the picture: a damaged one, or another file by its name, it cannot. */
async function canBeShown(file: File): Promise<boolean> {
  const url = URL.createObjectURL(file)
  try {
    return await new Promise<boolean>((done) => {
      const image = new Image()
      image.onload = () => done(true)
      image.onerror = () => done(false)
      image.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Picking a photo, cropping it and setting it, and taking it off with an Undo: the hidden file
 * input, the crop dialog and what went wrong, for whatever shows the photo to wire to its buttons.
 */
export function usePhotoPicker(writes: PhotoWrites) {
  const say = useUndo()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const take = async (picked: File | undefined) => {
    if (!picked) return
    const wrong = await photoProblem(picked)
    setProblem(wrong)
    if (!wrong) setFile(picked)
  }
  const set = async (crop: Crop) => {
    if (!file) return
    setBusy(true)
    try {
      await writes.set(file, crop)
      setFile(null)
      setProblem(null)
    } catch (e) {
      setFile(null)
      setProblem(refusalText(e) ?? 'Couldn’t set the photo. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    setProblem(null)
    try {
      const { undoToken } = await writes.remove()
      say.offer({ said: 'Photo removed', undo: () => writes.restore(undoToken) })
    } catch (e) {
      say.failed(() => void remove(), refusalText(e), 'Couldn’t remove the photo.')
    }
  }

  return {
    /** Opens the file chooser. */
    choose: () => input.current?.click(),
    /** A file dropped on the photo. */
    drop: (e: DragEvent) => {
      e.preventDefault()
      void take(e.dataTransfer.files[0])
    },
    remove,
    problem,
    /** The hidden input and, once a file is picked, the crop dialog. */
    parts: (
      <>
        <input
          ref={input}
          type="file"
          accept={KINDS.join(',')}
          hidden
          onChange={(e) => {
            void take(e.target.files?.[0])
            // The same file picked again is a change too.
            e.target.value = ''
          }}
        />
        {file && <CropDialog file={file} busy={busy} onSet={set} onCancel={() => setFile(null)} />}
      </>
    ),
  }
}

/**
 * A square in a round mask over the picture, moved by dragging and sized by scrolling or the
 * slider. Nothing is stored until Set photo.
 */
function CropDialog({
  file,
  busy,
  onSet,
  onCancel,
}: {
  file: File
  busy: boolean
  onSet: (crop: Crop) => void
  onCancel: () => void
}) {
  const url = useMemo(() => URL.createObjectURL(file), [file])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  const [at, setAt] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const area = useRef<Area | null>(null)
  const done = () => {
    const a = area.current
    if (!a || busy) return
    // Whole pixels, inside the picture: the server cuts exactly this.
    onSet({ x: Math.round(a.x), y: Math.round(a.y), size: Math.round(Math.min(a.width, a.height)) })
  }
  return (
    <Modal title="Crop your photo" onClose={onCancel}>
      <div className="flex flex-col gap-3 px-5 pt-4 pb-4">
        <div className="relative h-72 overflow-hidden rounded-control bg-ink">
          <Cropper
            image={url}
            crop={at}
            zoom={zoom}
            aspect={1}
            cropShape="round"
            showGrid={false}
            onCropChange={setAt}
            onZoomChange={setZoom}
            onCropComplete={(_, pixels) => {
              area.current = pixels
            }}
          />
        </div>
        <ZoomSlider zoom={zoom} onZoom={setZoom} />
        <p className="text-meta text-muted">Drag to move. Scroll or use the slider to zoom.</p>
      </div>
      <Foot>
        <button type="button" onClick={onCancel} className={BUTTON.secondary}>
          Cancel
        </button>
        <button type="button" onClick={done} aria-disabled={busy} className={BUTTON.primary}>
          Set photo
        </button>
      </Foot>
    </Modal>
  )
}

/** As far in as react-easy-crop goes by default. */
const MAX_ZOOM = 3

function ZoomSlider({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  const step = (by: number) => onZoom(Math.min(MAX_ZOOM, Math.max(1, zoom + by)))
  return (
    <div className="flex items-center gap-2 text-muted">
      <button type="button" aria-label="Zoom out" onClick={() => step(-0.25)} className="px-1">
        −
      </button>
      <input
        type="range"
        aria-label="Zoom"
        min={1}
        max={MAX_ZOOM}
        step={0.01}
        value={zoom}
        onChange={(e) => onZoom(Number(e.target.value))}
        className="min-w-0 flex-1 accent-ink"
      />
      <button type="button" aria-label="Zoom in" onClick={() => step(0.25)} className="px-1">
        +
      </button>
    </div>
  )
}

function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
      {children}
    </div>
  )
}
