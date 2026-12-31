import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, ChevronDown, Settings, UserRound } from 'lucide-react'
import { useData } from './data.ts'
import { heroes, isHero, maxName, type Hero } from './heroes.ts'
import { useSynced } from './profile.ts'
import { LogOut } from './SignIn.tsx'
import { Modal } from './Titles.tsx'

const picture = (hero: Hero) => '/heroes/' + hero + '.svg'

type Page = 'saved' | 'settings'

// The signed-in person's icon and first name, which open their menu.
export function Me({
  page,
  go,
  editing,
  edit,
}: {
  page: string
  go: (page: Page) => void
  editing: boolean
  edit: (open: boolean) => void
}) {
  const [name, setName] = useSynced('name', '')
  const [icon, setIcon] = useSynced('icon', 'superhero')
  const [menu, setMenu] = useState<HTMLElement>()
  const hero = isHero(icon) ? icon : 'superhero'
  function save(nextName: string, nextHero: Hero) {
    if (nextName !== name) setName(nextName)
    if (nextHero !== icon) setIcon(nextHero)
    edit(false)
  }
  function choose(action: () => void) {
    setMenu(undefined)
    action()
  }
  return (
    <>
      <button
        className="me"
        aria-haspopup="dialog"
        aria-expanded={!!menu}
        aria-label={'Your menu' + (name && ', ' + name)}
        onClick={(e) => setMenu(e.currentTarget)}
      >
        <img src={picture(hero)} alt="" />
        {name && <span>{name}</span>}
        <ChevronDown size={18} />
      </button>
      {/* Outside the header, whose button styles don't suit these. */}
      {menu &&
        createPortal(
          <Menu under={menu} close={() => setMenu(undefined)}>
            <button onClick={() => choose(() => edit(true))}>
              <UserRound size={20} /> Profile
            </button>
            <button
              aria-current={page === 'saved' ? 'page' : undefined}
              onClick={() => choose(() => go('saved'))}
            >
              <Bookmark size={20} /> Watchlist
            </button>
            <button
              aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => choose(() => go('settings'))}
            >
              <Settings size={20} /> Settings
            </button>
            <hr />
            <LogOut />
          </Menu>,
          document.body,
        )}
      {editing &&
        createPortal(
          <Modal label="Your profile" close={() => edit(false)}>
            <div className="settings profile">
              <Editor name={name} hero={hero} save={save} />
              <SignedInAs />
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

// A dialog keeps the TV remote and Tab key inside the menu.
function Menu({
  under,
  close,
  children,
}: {
  under: HTMLElement
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    // The TV app is zoomed, and older TV browsers leave that out of these sizes.
    const from = el.getBoundingClientRect()
    const to = under.getBoundingClientRect()
    const zoom = from.width / el.offsetWidth
    el.style.top = (to.bottom - from.top) / zoom + 12 + 'px'
    el.style.right = (from.right - to.right) / zoom + 'px'
    // The menu stays put, so it would come away from the icon.
    const moved = ['scroll', 'resize', 'popstate']
    for (const event of moved) window.addEventListener(event, close)
    return () => {
      for (const event of moved) window.removeEventListener(event, close)
      el.close()
      under.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="menu"
      aria-label="Your menu"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div>{children}</div>
    </dialog>
  )
}

function SignedInAs() {
  const { data } = useData<{ email: string }>('session')
  return data ? <p className="signed-in">Signed in as {data.email}</p> : null
}

function Editor({
  name,
  hero,
  save,
}: {
  name: string
  hero: Hero
  save: (name: string, hero: Hero) => void
}) {
  const [picked, pick] = useState(hero)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    save(String(new FormData(e.currentTarget).get('name') ?? '').trim(), picked)
  }
  return (
    <form onSubmit={submit}>
      <h2>Your profile</h2>
      <label>
        First name
        <input name="name" defaultValue={name} maxLength={maxName} autoComplete="given-name" />
      </label>
      <h3>Icon</h3>
      <div className="heroes" role="group" aria-label="Icon">
        {(Object.keys(heroes) as Hero[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={picked === id}
            aria-label={heroes[id]}
            title={heroes[id]}
            onClick={() => pick(id)}
          >
            <img src={picture(id)} alt="" />
          </button>
        ))}
      </div>
      <button className="action">Save</button>
    </form>
  )
}
