import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { Waiting } from '../ui/Waiting'
import Markdown, { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown'
import { memberIn } from '@ctws/core'
import rehypeSanitize from 'rehype-sanitize'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { PluggableList } from 'unified'
import { addressIn, space } from '../http/space'
import { MERMAID_LANG, noteFeatures } from './features'
import { FORMULA } from './formula'
import { remarkBr } from './lineBreaks'
import { MentionContext, mentionOf, taggedLine } from './mention'
import { OPEN_ARROW } from './openArrow'
import { OutsidePicture, OutsidePicturesOffered, PicturesShown, ShowPictures } from './ShowPictures'
import { rehypeOutsidePictures } from './outsidePictures'
import { noteSchema, rehypeSmallSchemes } from './schema'
import { PhotoIcon } from '../ui/icons'
import { isLetter, leads, webAddress } from './webAddress'
import './notes.css'

/**
 * A note in reading mode. KaTeX, mermaid and highlight.js are fetched per note, only when
 * `noteFeatures` finds maths, a mermaid fence or a fenced language.
 */

const MermaidDiagram = lazy(() => import('./MermaidDiagram'))

/** `rehype-sanitize` always runs before anything that adds to the note: KaTeX and highlight.js. */
const BASE_REHYPE: PluggableList = [
  rehypeSmallSchemes,
  [rehypeSanitize, noteSchema],
  rehypeOutsidePictures,
]
/** A line ends where it was ended, as in the editor: a pasted signature keeps its two lines. */
const REMARK: PluggableList = [remarkGfm, remarkMath, remarkBr, remarkBreaks]

/**
 * Where a link may go: a mention or a member to `NoteLink`, the addresses the editor opens, and the
 * app's own. Anything else has no address, and is its words. A picture's address is the library's
 * to check.
 */
const linkAddress = (url: string, attribute: string) => {
  if (attribute !== 'href') return defaultUrlTransform(url)
  return mentionOf(url) || memberIn(url) || leads(url) ? url : ''
}

/** What an element says: its text, and what its pictures are called. */
const said = (el: NonNullable<ExtraProps['node']>): string =>
  el.children
    .map((child) =>
      child.type === 'text'
        ? child.value
        : child.type === 'element'
          ? child.tagName === 'img'
            ? String(child.properties.alt ?? '')
            : said(child)
          : '',
    )
    .join('')

/** A heading that says which line of the note it is on, for a jump to it from its contents. */
const heading = (Level: 'h1' | 'h2' | 'h3') =>
  function Heading({ node, children }: ExtraProps & { children?: ReactNode }) {
    return <Level data-line={node?.position?.start.line}>{children}</Level>
  }

/** The note's Markdown, for what is told by the line it is on. */
const Source = createContext('')

/** A link in a note: a mention drawn as the reader draws them, else a way out of the app. */
function NoteLink({
  href,
  silent,
  picture,
  end,
  children,
}: {
  href: string | undefined
  /** Whether it has no words of its own to be called by. */
  silent: boolean
  /** Whether it stands for a picture from outside. */
  picture: boolean
  /** Where it ends in the note. */
  end: number | undefined
  children: ReactNode
}) {
  const draw = useContext(MentionContext)
  const source = useContext(Source)
  const mention = mentionOf(href)
  if (mention) {
    const words = typeof children === 'string' ? children : String(children ?? '')
    // Without a reader to draw it, the words alone: its address goes nowhere outside the app.
    const line = mention.type === 'task' && end ? taggedLine(source, end) : undefined
    return draw ? draw({ ...mention, words, line }) : <span>{children}</span>
  }
  // A member has no page: a name and no link.
  if (memberIn(href)) return <span className="note-member">{children}</span>
  if (!href) return <span>{children}</span>
  // A page of the app, unless it says its workspace, is of the workspace the note is in.
  const to = /^\/(?!\/|t\/|api\/)/.test(href) ? addressIn(space.team, href) : href
  return (
    <a
      href={to}
      target={isLetter(href) ? undefined : '_blank'}
      rel="noreferrer noopener"
      aria-label={silent ? href : undefined}
    >
      {picture && <PhotoIcon aria-hidden="true" className="note-picture" />}
      {children}
      {/* Only a sign, as the whole link is pressed; none on the app's own pages. */}
      {webAddress(href) && (
        <span className="note-open" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={OPEN_ARROW.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {OPEN_ARROW.paths.map((d) => (
              <path key={d} d={d} />
            ))}
          </svg>
        </span>
      )}
    </a>
  )
}

const components: Components = {
  h1: heading('h1'),
  h2: heading('h2'),
  h3: heading('h3'),
  /**
   * `pre`, not `code`: a diagram replaces the whole block, and a `<div>` inside `<pre>` is invalid.
   * The source is read off the hast node because `children` are already React elements.
   */
  pre({ node, children }) {
    const first = node?.children?.[0]
    if (first?.type === 'element' && first.tagName === 'code') {
      const className = first.properties?.className
      const classes = Array.isArray(className) ? className.map(String) : []
      // In any case: ```Mermaid is a diagram too.
      if (classes.some((c) => c.toLowerCase() === `language-${MERMAID_LANG}`)) {
        const source = first.children
          .map((child) => (child.type === 'text' ? child.value : ''))
          .join('')
        return (
          <Suspense fallback={<Waiting />}>
            <MermaidDiagram source={source} />
          </Suspense>
        )
      }
    }
    return <pre>{children}</pre>
  },
  /**
   * GFM's task-list checkbox, drawn as a mark: reading mode holds no controls. Named Checked/Empty
   * because accessible names match by substring, and Done is already a task status on this panel.
   */
  input({ checked }) {
    return (
      <span
        role="img"
        aria-label={checked ? 'Checked' : 'Empty'}
        className="relative top-px mr-1.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-small border border-line-strong align-text-top"
      >
        {checked && (
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" className="text-ink">
            <path
              d="M2 5.2 4 7.2 8 3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        )}
      </span>
    )
  },
  /**
   * A mention is drawn by whoever reads the note, a chip in the app; any other link
   * leaves the app, so it opens in a new tab with no referrer.
   */
  a({ node, href, children }) {
    const link = (
      <NoteLink
        href={href}
        silent={!!node && said(node).trim() === ''}
        picture={node?.properties.dataPicture !== undefined}
        end={node?.position?.end.offset}
      >
        {children}
      </NoteLink>
    )
    if (!href || node?.properties.dataPicture !== 'shown') return link
    return <OutsidePicture address={href} words={said(node)} link={link} />
  },
  /** Only `rehypeOutsidePictures` makes one: a note has none of its own. */
  button({ node }) {
    return <ShowPictures count={Number(node?.properties.dataPictures)} />
  },
  /** A wide table scrolls itself, so the pane never scrolls sideways. */
  table({ children }) {
    return (
      <div className="max-w-full overflow-x-auto">
        <table>{children}</table>
      </div>
    )
  },
}

export default function NoteMarkdown({ source }: { source: string }): ReactNode {
  const features = useMemo(() => noteFeatures(source), [source])
  const [katex, setKatex] = useState<PluggableList | null>(null)
  const [hljs, setHljs] = useState<PluggableList | null>(null)
  const offered = useContext(OutsidePicturesOffered)
  // The text the press was made on: one changed since may hold a picture nobody has asked for.
  const [shownOf, setShownOf] = useState<string | null>(null)
  const shown = offered && shownOf === source

  useEffect(() => {
    if (!features.math || katex !== null) return
    let live = true
    void (async () => {
      const [mod] = await Promise.all([
        import('rehype-katex'),
        // KaTeX's self-hosted stylesheet, fetched only with this chunk.
        import('katex/dist/katex.min.css'),
      ])
      if (live) setKatex([[mod.default, FORMULA]])
    })()
    return () => {
      live = false
    }
  }, [features.math, katex])

  useEffect(() => {
    if (!features.highlight || hljs !== null) return
    let live = true
    void (async () => {
      const mod = await import('rehype-highlight')
      if (live) {
        setHljs([
          [
            mod.default,
            {
              // Never guess: an unknown language stays plain text.
              detect: false,
              ignoreMissing: true,
            },
          ],
        ])
      }
    })()
    return () => {
      live = false
    }
  }, [features.highlight, hljs])

  if (features.tooMuch)
    return (
      <p data-note-md className="max-w-full whitespace-pre-wrap">
        {source}
      </p>
    )

  // Until a renderer arrives, the block shows the note's plain text.
  const rehypePlugins = [...BASE_REHYPE, ...(katex ?? []), ...(hljs ?? [])]

  return (
    <div data-note-md className="max-w-full">
      <Source value={source}>
        <PicturesShown value={{ shown, toggle: () => setShownOf(shown ? null : source) }}>
          <Markdown
            remarkPlugins={REMARK}
            rehypePlugins={rehypePlugins}
            components={components}
            urlTransform={linkAddress}
          >
            {source}
          </Markdown>
        </PicturesShown>
      </Source>
    </div>
  )
}
