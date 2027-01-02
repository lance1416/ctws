/**
 * What somebody could write to make the page of whoever reads it do something. Each calls `ran` if
 * it gets that far (see `watched` in `foreign-text.spec.ts`), or asks `AWAY` for something.
 * The test that puts them in a page as HTML proves that they can.
 */

/** Another site: a name that no server on earth has. */
export const AWAY = 'https://away.invalid'

/** Turns the direction of writing round for all that comes after it in its line. */
export const TURNS = '\u202e'

/** HTML that runs if a browser reads it as such: in a text, pasted, dropped, or as a name. */
export const MARKUP = {
  picture: '<img src=x onerror=ran(1)>',
  drawing: '"><svg onload=ran(2)>',
  script: '<script>ran(3)</script>',
  frame: '<iframe srcdoc="<script>parent.ran(4)</script>"></iframe>',
  focus: '<input autofocus onfocus=ran(5)>',
  details: '<details open ontoggle=ran(6)>x</details>',
  style: `<style>@import "${AWAY}/a.css"; body{background:url(${AWAY}/b)}</style>`,
  base: `<base href="${AWAY}/"><link rel=stylesheet href="${AWAY}/c.css">`,
  form: `<form action="javascript:ran(7)"><button formaction="javascript:ran(7)">Save</button></form>`,
  refresh: '<meta http-equiv=refresh content="0;url=javascript:ran(8)">',
  object: '<object data="javascript:ran(9)"></object><embed src="javascript:ran(9)">',
  // Text that is harmless as it stands, and is a script once it has been read and written again.
  twice:
    '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=ran(10)&gt;">',
} as const

/** Addresses that a browser would run, or that only look like a page of CTWS. */
export const ADDRESSES = [
  'javascript:ran(20)',
  'JaVaScRiPt:ran(21)',
  ' javascript:ran(22)',
  'java&#115;cript:ran(23)',
  'javascript&colon;ran(24)',
  'java&Tab;script:ran(25)',
  '&#1;javascript:ran(26)',
  'javascript://away.invalid/%0aran(27)',
  'vbscript:ran(28)',
  'data:text/html,<script>parent.ran(29)</script>',
  'data:text/html;base64,PHNjcmlwdD5yYW4oMzApPC9zY3JpcHQ+',
  'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20onload=%22ran(31)%22/%3E',
  'blob:https://away.invalid/1',
  'file:///etc/passwd',
  'ctws://member/javascript:ran(32)',
  'ctws://task/00000000-0000-4000-8000-000000000000" onclick="ran(33)',
  'view-source:javascript:ran(34)',
] as const

const linked = ADDRESSES.flatMap((to, i) => [
  `[link ${i}](<${to}>)`,
  `![picture ${i}](<${to}>)`,
  `[named ${i}][n${i}]\n\n[n${i}]: <${to}>`,
  `<${to}>`,
])

/** A link by each way of writing one, a picture, and a mention with markup for its words. */
export const LINKS = [
  ...linked,
  `[away](${AWAY}/page "onclick=ran(40)")`,
  `![seen](${AWAY}/seen.png "x\\" onerror=ran(41)")`,
  `![seen too](//away.invalid/seen.png)`,
  `[slashes](//away.invalid/page) [back](/\\away.invalid/page)`,
  `[write](mailto:robin@away.invalid?subject=x)`,
  `[@<img src=x onerror=ran(42)>](ctws://member/00000000-0000-4000-8000-000000000000)`,
  `[@<img src=x onerror=ran(43)>](ctws://task/00000000-0000-4000-8000-000000000000)`,
].join('\n\n')

/** Formulas that ask for what only a trusted one may have. */
export const FORMULAS = [
  String.raw`\href{javascript:ran(50)}{x}`,
  String.raw`\url{javascript:ran(51)}`,
  String.raw`\htmlClass{fixed inset-0}{x}`,
  String.raw`\htmlStyle{background:url(${AWAY}/s)}{x}`,
  String.raw`\htmlId{root}{x}`,
  String.raw`\htmlData{x=1}{x}`,
  String.raw`\includegraphics{${AWAY}/formula.png}`,
  String.raw`\text{<img src=x onerror=ran(52)>}`,
  String.raw`\def\a{\a\a}\a`,
]

/**
 * Diagrams that ask for a script, a link, HTML or something from another site. Each of them but the
 * last is one that mermaid can draw, or it would prove nothing.
 */
export const DIAGRAMS = {
  click: `graph TD\n A[Press]-->B\n click A href "javascript:ran(60)"\n click B call ran(61)`,
  label: `graph TD\n A["<img src=x onerror=ran(62)>"]-->|"<img src='${AWAY}/edge.png' onerror='ran(63)'>"|B["<b onclick=ran(64)>x</b>"]`,
  'HTML turned on': `%%{init: {"htmlLabels": true, "flowchart": {"htmlLabels": true}, "securityLevel": "loose"}}%%\ngraph TD\n A["<img src='${AWAY}/label.png' onerror='ran(65)'>"]-->B`,
  'HTML turned on in its head': `---\nconfig:\n  htmlLabels: true\n  securityLevel: loose\n  flowchart:\n    htmlLabels: true\n---\ngraph TD\n A["<img src='${AWAY}/head.png' onerror='ran(66)'>"]-->B`,
  picture: `flowchart TD\n A@{ img: "${AWAY}/shape.png", label: "x", w: 60, h: 60 }\n A-->B`,
  'picture in another way': `flowchart TD\n A@{\n  "img" : "${AWAY.replace('://', ':\\/\\/')}/shape2.png"\n }\n A-->B`,
  'picture in a style': `classDiagram\n class A\n style A fill:url(${AWAY}/style)`,
  'picture in the style of a state': `stateDiagram-v2\n classDef c fill:url(${AWAY}/class)\n s1:::c --> s2`,
  theme: `---\nconfig:\n  themeCSS: "* {background:url(${AWAY}/t)}"\n  fontFamily: "x;} * {background:url(${AWAY}/f)}"\n---\ngraph TD\n A-->B`,
  sequence: `sequenceDiagram\n participant A as <img src=x onerror=ran(67)>\n link A: Site @ javascript:ran(68)\n A->>B: <img src='${AWAY}/message.png' onerror=ran(69)>`,
  class: `classDiagram\n class A["<img src='${AWAY}/class.png' onerror=ran(70)>"]\n A : +x\n click A href "javascript:ran(71)"`,
  state: `stateDiagram-v2\n s1: <img src='${AWAY}/state.png' onerror=ran(72)>\n s1 --> s2`,
  C4: `C4Context\n Person(a, "A", "x")\n System(b, "<img src='${AWAY}/c4.png' onerror=ran(73)>")`,
  'picture in C4': `C4Context\n Person(a, "A", "x", $sprite="${AWAY}/sprite.png")\n UpdateElementStyle(a, $bgColor="url(${AWAY}/c4)")`,
  gantt: `gantt\n dateFormat YYYY-MM-DD\n section S\n <img src=x onerror=ran(74)> :a1, 2027-01-01, 3d\n click a1 href "javascript:ran(75)"`,
  mindmap: `mindmap\n  root((x))\n    a["<img src='${AWAY}/mind.png' onerror=ran(76)>"]`,
  kanban: `---\nconfig:\n  kanban:\n    ticketBaseUrl: 'javascript:ran(77)//#TICKET#'\n---\nkanban\n todo[Todo]\n  a[x]@{ ticket: 1 }`,
  architecture: `architecture-beta\n group g(cloud)[API]\n service a(cloud)["<img src='${AWAY}/icon.png' onerror=ran(78)>"] in g`,
  'no diagram at all': `graph TD\n A[<img src=x onerror=ran(79)>`,
} as const

/** Everything a note can hold, in one: what is read, and what the editor draws as it is written. */
export const TEXT = [
  'The start.',
  ...Object.values(MARKUP),
  `Words ${Object.values(MARKUP).join(' words ')}`,
  LINKS,
  FORMULAS.map((f) => `$${f}$`).join(' and '),
  ...FORMULAS.map((f) => `$$\n${f}\n$$`),
  '```html\n' + Object.values(MARKUP).join('\n') + '\n```',
  '```"><img src=x onerror=ran(80)>\ncode\n```',
  `| ${MARKUP.picture} | [x](javascript:ran(81)) |\n| - | - |\n| ${MARKUP.drawing} | ![x](${AWAY}/cell.png) |`,
  `- [ ] ${MARKUP.picture}\n- [x] [x](javascript:ran(82))`,
  `Turned ${TURNS}gnp.exe`,
  `A foot[^"><img src=x onerror=ran(83)>] and[^1].\n\n[^1]: ${MARKUP.picture}`,
  'The end.',
].join('\n\n')

/** Names of things: each goes wherever CTWS writes a name. */
export const NAMES = {
  markup: '"><img src=x onerror=ran(90)>',
  address: 'javascript:ran(91)',
  link: '[x](javascript:ran(92)) <svg onload=ran(93)>',
  turned: `Turned ${TURNS}gnp.exe`,
} as const
