import { parseTime } from '@ctws/core'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { AlertIcon } from '../../platform/ui/icons'

/**
 * The one time field, on a 24-hour clock wherever it is opened: the browser's own follows the
 * computer's language, and shows 16:58 as "04:58 PM". Typed any way ("16:30", "1630", "4:30 pm"), it
 * is set as it is typed and laid out once left. Words that are no time set nothing: they stay, with
 * why under the box, on a line of its own in a row that wraps.
 */
export function TimeField({
  value,
  onChange,
  label,
  disabled,
  onKeyDown,
  className,
}: {
  /** `HH:MM`, or empty for none. */
  value: string
  /** The time as typed so far; empty once the box is emptied. */
  onChange: (next: string) => void
  /** The field's name for assistive technology. */
  label: string
  disabled?: boolean
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  className: string
}) {
  const [text, setText] = useState(value)
  /** What the box last gave, told from a value set from outside while it is typed in. */
  const given = useRef(value)
  /** The value the box was entered with, for words that are no time. */
  const before = useRef(value)
  /** A press puts the caret among the digits: the first one in takes the whole time instead. */
  const entering = useRef(false)
  useEffect(() => {
    if (value === given.current) return
    given.current = value
    before.current = value
    setText(value)
    setRefused(false)
  }, [value])
  /** Left, or sent, with words that are no time. */
  const [refused, setRefused] = useState(false)
  const why = useId()
  const unread = text.trim() !== '' && parseTime(text) === null

  return (
    <>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="Time"
        aria-label={`${label}, 24 hours`}
        aria-invalid={refused || undefined}
        aria-describedby={refused ? why : undefined}
        data-reads={label.replace(', ', ' ')}
        data-unread={unread || undefined}
        disabled={disabled}
        value={text}
        onFocus={(e) => {
          before.current = value
          e.target.select()
        }}
        onMouseDown={(e) => {
          entering.current = document.activeElement !== e.currentTarget
        }}
        onClick={(e) => {
          if (entering.current) e.currentTarget.select()
          entering.current = false
        }}
        onChange={(e) => {
          const typed = e.target.value
          setText(typed)
          setRefused(false)
          const next = typed.trim() === '' ? '' : (parseTime(typed) ?? before.current)
          given.current = next
          if (next !== value) onChange(next)
        }}
        onBlur={() => {
          if (unread) return setRefused(true)
          given.current = value
          setText(value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && unread) {
            // What is no time is not the form's to save, by Enter or by its own keys.
            e.preventDefault()
            e.stopPropagation()
            setRefused(true)
            return
          }
          onKeyDown?.(e)
        }}
        className={`${className} tabular-nums`}
      />
      {refused && (
        <p
          id={why}
          role="alert"
          className="order-last flex basis-full items-start gap-1 text-meta text-stop-t"
        >
          <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          Use a time from 00:00 to 23:59
        </p>
      )}
    </>
  )
}
