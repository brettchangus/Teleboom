import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  acceptInvite,
  approveTv,
  claimTv,
  confirmEmail,
  google,
  hasGoogle,
  newTvLink,
  openReset,
  requestReset,
  resetPassword,
  signIn,
  signOut,
  start,
  tvCode,
  type Arrival,
} from './account.ts'
import { useData } from './data.ts'
import { allSaved, forgetProfile } from './profile.ts'
import { Loading } from './Titles.tsx'
import { Qr } from './Qr.tsx'
import { isTv } from './tv.ts'

const text = (e: unknown) =>
  e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : 'Check your internet connection, then try again.'

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="message access">
      <img src="/teleboom.svg" alt="" />
      <h1>{title}</h1>
      {children}
    </main>
  )
}

export function SignIn({ arrival, done }: { arrival?: Arrival; done: () => void }) {
  const [mode, setMode] = useState<'form' | 'forgot' | 'invite' | 'recovery' | 'working'>(
    arrival && arrival.type !== 'failed' ? 'working' : 'form',
  )
  const [error, setError] = useState(arrival?.type === 'failed' ? arrival.message : '')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [withGoogle, setWithGoogle] = useState(false)
  const access = useRef<unknown>(undefined)
  const opened = useRef(false)
  const invite = arrival?.type === 'invite' ? arrival.token : undefined

  useEffect(() => {
    if (!isTv) hasGoogle().then(setWithGoogle, () => {})
    // Links work once, so never open one twice.
    if (!arrival || opened.current) return
    opened.current = true
    const failed = (e: unknown) => {
      setError(text(e))
      setMode('form')
    }
    if (arrival.type === 'invite') setMode('invite')
    else if (arrival.type === 'token') start(arrival.token).then(done, failed)
    else if (arrival.type === 'confirm') confirmEmail(arrival.token).then(done, failed)
    else if (arrival.type === 'recovery')
      openReset(arrival.token).then((token) => {
        access.current = token
        setMode('recovery')
      }, () => failed(new Error('That reset link has expired. Request a new one.')))
  }, [])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const values = new FormData(form)
    const email = String(values.get('email') ?? '').trim()
    const password = String(values.get('password') ?? '')
    // The TV keyboard's Enter key moves from the email to the password.
    const empty = [...form.querySelectorAll('input')].find((input) => !input.value.trim())
    if (empty) return empty.focus()
    // Leaving the box closes the TV's keyboard.
    if (isTv) form.querySelector<HTMLElement>('.action')?.focus()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (mode === 'forgot') {
        await requestReset(email)
        setMode('form')
        setNotice('If that email has an account, a reset link is on its way.')
      } else {
        if (mode === 'invite') await acceptInvite(invite!, password)
        else if (mode === 'recovery') await resetPassword(access.current, password)
        else await signIn(email, password)
        done()
      }
    } catch (e) {
      setError(text(e))
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'working') return <Loading />
  const choosing = mode === 'invite' || mode === 'recovery'
  const form = (
    <form className="sign-in" onSubmit={submit} noValidate>
      {!choosing && (
        <input
          name="email"
          aria-label="Email"
          placeholder="Email"
          inputMode="email"
          autoCapitalize="none"
          autoComplete="username"
          autoCorrect="off"
          spellCheck={false}
        />
      )}
      {mode !== 'forgot' && (
        <input
          key={mode}
          name="password"
          type="password"
          aria-label={choosing ? 'New password' : 'Password'}
          placeholder={choosing ? 'New password' : 'Password'}
          autoComplete={choosing ? 'new-password' : 'current-password'}
        />
      )}
      <button className="action" disabled={busy}>
        {busy ? 'One moment…' : mode === 'forgot' ? 'Email a reset link' : choosing ? 'Save and continue' : 'Sign in'}
      </button>
      {withGoogle && (mode === 'form' || mode === 'invite') && (
        <button type="button" className="outline" onClick={() => google(invite)}>
          Continue with Google
        </button>
      )}
      {!isTv && !choosing && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setError('')
            setMode(mode === 'forgot' ? 'form' : 'forgot')
          }}
        >
          {mode === 'forgot' ? 'Back to sign in' : 'Forgot password?'}
        </button>
      )}
    </form>
  )
  return (
    <Page
      title={
        mode === 'invite'
          ? 'Welcome to Teleboom'
          : mode === 'recovery'
            ? 'Choose a new password'
            : mode === 'forgot'
              ? 'Reset your password'
              : 'Sign in to Teleboom'
      }
    >
      <p role={error ? 'alert' : 'status'}>
        {error ||
          notice ||
          (mode === 'invite' ? 'Choose a password to finish setting up your account.' : '')}
      </p>
      {isTv ? (
        <div className="sign-in-ways">
          {form}
          <TvLink done={done} />
        </div>
      ) : (
        form
      )}
    </Page>
  )
}

function TvLink({ done }: { done: () => void }) {
  const [link, setLink] = useState<{ secret: string; id: string }>()
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (expired) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    newTvLink().then((next) => {
      if (stopped) return
      setLink(next)
      const end = Date.now() + 10 * 60_000
      const check = async () => {
        const ready = await claimTv(next.secret).catch(() => false)
        if (stopped) return
        if (ready) done()
        else if (Date.now() > end) setExpired(true)
        else timer = setTimeout(check, 3000)
      }
      timer = setTimeout(check, 3000)
    }, () => {})
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [expired])
  if (expired)
    return (
      <div className="tv-link">
        <p>The QR code expired.</p>
        <button className="outline" onClick={() => setExpired(false)}>
          New QR code
        </button>
      </div>
    )
  if (!link) return null
  return (
    <div className="tv-link">
      <Qr url={location.origin + '/#tv=' + link.id} label="TV sign-in QR code" />
      <p>
        Or scan to sign in on your phone.
        <strong>{tvCode(link.id)}</strong>
      </p>
    </div>
  )
}

export function ApproveTv({ id, done }: { id: string; done: () => void }) {
  const [state, setState] = useState<'ask' | 'busy' | 'approved'>('ask')
  const [error, setError] = useState('')
  async function approve() {
    setState('busy')
    try {
      await approveTv(id)
      setState('approved')
    } catch (e) {
      setError(text(e))
      setState('ask')
    }
  }
  if (state === 'approved')
    return (
      <Page title="Your TV is signed in">
        <p role="status">It will continue in a few seconds.</p>
        <div className="sign-in">
          <button className="action" onClick={done}>
            Open Teleboom here
          </button>
        </div>
      </Page>
    )
  return (
    <Page title="Sign in your TV?">
      <p role={error ? 'alert' : undefined}>
        {error || 'Continue only if your own TV shows this code.'}
      </p>
      <strong className="tv-code">{tvCode(id)}</strong>
      <div className="sign-in">
        <button className="action" disabled={state === 'busy'} onClick={approve}>
          {state === 'busy' ? 'One moment…' : 'Sign in the TV'}
        </button>
        <button className="text-button" onClick={done}>
          Cancel
        </button>
      </div>
    </Page>
  )
}

export function AccountCard() {
  const { data } = useData<{ email: string }>('session')
  const [error, setError] = useState('')
  if (!data) return null
  async function leave() {
    try {
      await allSaved()
      await signOut()
      forgetProfile()
      location.assign('/')
    } catch (e) {
      setError(text(e))
    }
  }
  return (
    <section className="account">
      <h2>Account</h2>
      <p>{data.email}</p>
      <button
        className="outline"
        onClick={leave}
      >
        Sign out {isTv ? 'on this TV' : 'on this device'}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
