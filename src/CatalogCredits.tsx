import type { ReactNode } from 'react'
import type { CatalogSource } from './catalog.ts'

function CreditLink({ url, children }: { url?: string; children: ReactNode }) {
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : children
}

export function CatalogCredits({ source, about = false }: { source: CatalogSource; about?: boolean }) {
  const catalog = (
    <CreditLink url={source.url}>
      {source.logo ? <img width="100" src={source.logo} alt={source.name} /> : source.name}
    </CreditLink>
  )
  const availability = (
    <CreditLink url={source.availabilityUrl}>{source.availability}</CreditLink>
  )
  if (about) {
    return (
      <>
        <p>
          Streaming availability by {availability}. Some free providers require a library card or
          an account.
        </p>
        {source.logo ? catalog : <p>Catalog by {catalog}.</p>}
        {source.notice && <p>{source.notice}</p>}
        {source.credits?.map(({ text, url }) => (
          <p key={text}><CreditLink url={url}>{text}</CreditLink></p>
        ))}
      </>
    )
  }
  return (
    <>
      {source.logo && catalog}
      <div>
        {!source.logo && <>Catalog by {catalog}. </>}
        Availability by {availability}.
        {source.notice && <><br />{source.notice}</>}
      </div>
    </>
  )
}
