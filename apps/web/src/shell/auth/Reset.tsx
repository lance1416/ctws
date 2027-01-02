import { api } from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { call, problemText } from '../../platform/http/api'
import { Button } from '../../platform/ui/Button'
import { newPasswordProblem, PasswordField } from './fields'
import { isLinkOver, isNoLink, useLinkToken } from './link'
import { LinkUnread, NothingLeft, SignedOutPage } from './SignedOutPage'
import { useForgetAccount } from './useForgetAccount'

const TITLE = 'New password'

/** What a link to set a new password opens. It signs nobody in, and names no account. */
export function Reset() {
  const token = useLinkToken()
  const isDone = (useLocation().state as { done?: boolean } | null)?.done === true
  const navigate = useNavigate()
  const forgetAccount = useForgetAccount()
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState<string>()

  const look = useQuery({
    queryKey: ['reset', token],
    queryFn: ({ signal }) =>
      call(api.auth.resetLook, { body: { token: token! } }, { signal }).then(() => true),
    enabled: token !== null,
    staleTime: Infinity,
  })
  const set = useMutation({
    mutationFn: () => call(api.auth.reset, { body: { token: token!, password } }),
    meta: { refresh: false, ownsError: true },
    onSuccess: () => {
      // Before the page forgets the link's own answer, which it would then read again.
      void navigate('/reset', { replace: true, state: { done: true } })
      forgetAccount()
    },
  })
  const submit = () => {
    if (set.isPending) return
    const problem = password === '' ? 'Enter a new password.' : newPasswordProblem(password)
    setWrong(problem)
    set.reset()
    if (!problem) set.mutate()
  }

  if (isDone)
    return (
      <NothingLeft
        title={TITLE}
        step="reset-done"
        heading="Your new password is set"
        about="You are signed out on all your devices. Sign in with the new password."
      />
    )
  if (token === null || isNoLink(look.error) || isLinkOver(set.error))
    return (
      <NothingLeft
        title={TITLE}
        step="reset-over"
        heading="This link does not work any more"
        about="Ask for a new one."
      />
    )
  if (!look.data) return <LinkUnread error={look.error} onRetry={() => void look.refetch()} />
  return (
    <SignedOutPage
      title={TITLE}
      step="reset"
      heading="Set a new password"
      about="You will be signed out on all your devices."
    >
      <form
        noValidate
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <PasswordField
          id="reset-password"
          label="New password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          wrong={wrong}
          rule
        />
        {set.error && (
          <p role="alert" className="mt-4 text-ui text-stop-t">
            {problemText(set.error)}
          </p>
        )}
        <Button
          look="primary"
          type="submit"
          disabled={set.isPending}
          className="mt-5 w-full justify-center"
        >
          Set password
        </Button>
      </form>
    </SignedOutPage>
  )
}
