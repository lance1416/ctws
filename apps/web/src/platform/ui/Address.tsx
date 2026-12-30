import { Fragment } from 'react'

/** An email or web address that goes to a second line after its "@" or a "/", or before a dot of the name, not in a word. */
export function Address({ children }: { children: string }) {
  return children.split(/(?<=[@/])|(?=\.[^@]*@)/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}
