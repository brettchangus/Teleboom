import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { heroes, isHero, maxName, type Hero } from './heroes.ts'
import { useSynced } from './profile.ts'
import { SignOut } from './SignIn.tsx'
import { Modal } from './Titles.tsx'

const picture = (hero: Hero) => '/heroes/' + hero + '.svg'

// The signed-in person's icon and first name.
export function Me({ editing, edit }: { editing: boolean; edit: (open: boolean) => void }) {
  const [name, setName] = useSynced('name', '')
  const [icon, setIcon] = useSynced('icon', 'superhero')
  const hero = isHero(icon) ? icon : 'superhero'
  function save(nextName: string, nextHero: Hero) {
    if (nextName !== name) setName(nextName)
    if (nextHero !== icon) setIcon(nextHero)
    edit(false)
  }
  return (
    <>
      <button
        className="me"
        title="Your profile"
        aria-label={'Your profile' + (name && ', ' + name)}
        onClick={() => edit(true)}
      >
        <img src={picture(hero)} alt="" />
        {name && <span>{name}</span>}
      </button>
      {editing &&
        // Outside the header, whose button styles don't suit the window.
        createPortal(
          <Modal label="Your profile" close={() => edit(false)}>
            <div className="settings profile">
              <Editor name={name} hero={hero} save={save} />
              <SignOut />
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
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
