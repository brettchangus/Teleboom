// Rebuilds server/awards.json. Run npm run awards after the Oscars and after
// Emmy nominations and winners are announced, then review the printed notes.
import { readFileSync, writeFileSync } from 'node:fs'
import { words } from '../src/catalog.ts'

const token = process.env.TMDB_READ_TOKEN?.trim()
if (!token) throw new Error('Add TMDB_READ_TOKEN to .env.local first.')

// Titles that the lookups below can't identify, by IMDb ID or Wikipedia name.
const corrections: Record<string, string> = {
  tt6386210: 'movie/430162', // Revolting Rhymes
  tt11422728: 'movie/776527', // Summer of Soul
  "Armistead Maupin's Tales of the City": 'tv/18745',
  "Armistead Maupin's More Tales of the City": 'tv/46502',
  "Armistead Maupin's Further Tales of the City": 'tv/46679',
  'Prime Suspect 2': 'tv/2583',
  'Prime Suspect 3': 'tv/2583',
  'Prime Suspect 5: Errors of Judgement': 'tv/2583',
  'Prime Suspect 6: The Last Witness': 'tv/2583',
  'Prime Suspect: The Final Act': 'tv/2583',
  'Return to Cranford': 'tv/14264',
  'The Assassination of Gianni Versace: American Crime Story': 'tv/64513',
  'The People v. O. J. Simpson: American Crime Story': 'tv/64513',
  'The Moneychangers': 'tv/26436',
}

type Nomination = { year: number; won: boolean }
type Listing = {
  id: number
  title?: string
  name?: string
  release_date?: string
  first_air_date?: string
  vote_count?: number
}
type Entry = { id: string; nominations: Nomination[] }

async function fetchOk(url: string, headers: Record<string, string> = {}) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Teleboom/1.0 (personal title search)', ...headers },
      signal: AbortSignal.timeout(30000),
    }).catch((error) => {
      if (attempt === 4) throw error
    })
    if (response?.ok) return response
    if (response?.status === 404) return
    if (attempt === 4) throw new Error('Request failed (' + response?.status + '): ' + new URL(url).pathname)
    const wait = Math.min(Number(response?.headers.get('retry-after')) || attempt * 5, 120)
    await new Promise((resolve) => setTimeout(resolve, wait * 1000))
  }
}

let nextStart = 0
async function tmdb<T>(path: string, params: Record<string, string> = {}) {
  // Stay below TMDB's limit of roughly 40 requests a second.
  const start = Math.max(Date.now(), nextStart)
  nextStart = start + 30
  await new Promise((resolve) => setTimeout(resolve, start - Date.now()))
  const url = 'https://api.themoviedb.org/3/' + path + '?' + new URLSearchParams(params)
  const response = await fetchOk(url, { Authorization: 'Bearer ' + token })
  return response && ((await response.json()) as T)
}

async function mapAll<T, R>(items: T[], work: (item: T) => Promise<R>) {
  const results: R[] = []
  const queue = items.entries()
  async function worker() {
    for (const [i, item] of queue) results[i] = await work(item)
  }
  await Promise.all(Array.from({ length: 16 }, worker))
  return results
}

function add(entries: Map<string, Entry>, id: string, nominations: Nomination[]) {
  const entry = entries.get(id) ?? { id, nominations: [] }
  entry.nominations.push(...nominations)
  entries.set(id, entry)
}

async function oscars() {
  const url = 'https://raw.githubusercontent.com/DLu/oscar_data/main/oscars.csv'
  const [header, ...rows] = (await (await fetchOk(url))!.text())
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
  const column = (name: string) => {
    const index = header.indexOf(name)
    if (index < 0) throw new Error('The Oscar dataset no longer has a ' + name + ' column.')
    return index
  }
  const [ceremony, group, film, filmId, winner] = ['Ceremony', 'Class', 'Film', 'FilmId', 'Winner'].map(column)
  // Early ceremonies didn't follow a yearly schedule.
  const early: Record<string, number> = { 3: 1930, 4: 1931, 5: 1932 }
  const films = new Map<string, { film: string; nominations: Nomination[] }>()
  for (const row of rows) {
    // Honorary and technical awards aren't nominations.
    if (row[group] === 'Special' || row[group] === 'SciTech') continue
    const year = early[row[ceremony]] ?? Number(row[ceremony]) + 1928
    for (const imdb of new Set((row[filmId] ?? '').split('|').filter((id) => /^tt\d+$/.test(id)))) {
      const entry = films.get(imdb) ?? { film: row[film], nominations: [] }
      entry.nominations.push({ year, won: row[winner] === 'True' })
      films.set(imdb, entry)
    }
  }
  const entries = new Map<string, Entry>()
  const missing: string[] = []
  await mapAll([...films], async ([imdb, { film, nominations }]) => {
    if (corrections[imdb]) return add(entries, corrections[imdb], nominations)
    const match = await tmdb<{ movie_results: Listing[]; tv_results: Listing[] }>('find/' + imdb, {
      external_source: 'imdb_id',
    })
    const movie = match?.movie_results[0]
    const show = match?.tv_results[0]
    if (movie) add(entries, 'movie/' + movie.id, nominations)
    else if (show) add(entries, 'tv/' + show.id, nominations)
    else missing.push(film + ' (' + nominations[0].year + ', ' + imdb + ')')
  })
  console.log('Oscars: ' + entries.size + ' of ' + films.size + ' films matched. Not on TMDB: ' + missing.length)
  console.log(missing.filter((film) => /\((19[89]|2)/.test(film)).join('\n'))
  return entries
}

type Show = { name: string; link?: string; movie: boolean; nominations: Nomination[] }

function emmyShows(text: string, movieCategory: boolean) {
  const start = text.indexOf('Winners and nominations==')
  const body = text.slice(start, text.indexOf('\n==Programs with multiple wins', start))
  const shows: Show[] = []
  let year = 0
  for (const row of body.split(/\n\|-/)) {
    const heading = /\[\[(\d{4}) in American television/.exec(row)
    if (heading) year = Number(heading[1])
    // Each title cell starts with italics, or bold italics for the winner.
    const cell = /\n\|\s*(?:[^\n|[\]]*\|\s*)?('{2,5}.+)/.exec(row)?.[1]
    if (!year || !cell) continue
    const link = /^'+\s*\[\[([^\]|#]+)/.exec(cell)?.[1]
    const name = cell
      .replace(/<br.*|<small.*|<ref.*|\{\{.*/i, '')
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
      .replace(/'{2,}/g, '')
      .trim()
    if (!name) continue
    shows.push({
      name,
      link,
      movie: movieCategory,
      nominations: [{ year, won: /background:\s*#FAEB86/i.test(row.split('\n')[0]) }],
    })
  }
  return shows
}

// Wikipedia links identify a show more reliably than its name.
async function wikidataIds(links: string[]) {
  const found = new Map<string, string>()
  for (let i = 0; i < links.length; i += 50) {
    const batch = links.slice(i, i + 50)
    const pages = await fetchOk(
      'https://en.wikipedia.org/w/api.php?' +
        new URLSearchParams({
          action: 'query',
          prop: 'pageprops',
          ppprop: 'wikibase_item',
          redirects: '1',
          titles: batch.join('|'),
          format: 'json',
          formatversion: '2',
        }),
    )
    type Move = { from: string; to: string }
    const { query } = (await pages!.json()) as {
      query: {
        normalized?: Move[]
        redirects?: Move[]
        pages: { title: string; pageprops?: { wikibase_item?: string } }[]
      }
    }
    const items = new Map(query.pages.map((p) => [p.title, p.pageprops?.wikibase_item]))
    const moved = new Map([...(query.normalized ?? []), ...(query.redirects ?? [])].map((m) => [m.from, m.to]))
    const wanted = new Map<string, string>()
    for (const link of batch) {
      let title = link
      for (let hop = 0; hop < 3; hop++) title = moved.get(title) ?? title
      const item = items.get(title)
      if (item) wanted.set(link, item)
    }
    const entities = await fetchOk(
      'https://www.wikidata.org/w/api.php?' +
        new URLSearchParams({
          action: 'wbgetentities',
          ids: [...new Set(wanted.values())].join('|'),
          props: 'claims',
          format: 'json',
        }),
    )
    type Claims = Record<string, { mainsnak: { datavalue?: { value: string } } }[] | undefined>
    const data = (await entities!.json()) as { entities: Record<string, { claims?: Claims }> }
    for (const [link, item] of wanted) {
      const claims = data.entities[item]?.claims
      const show = claims?.P4983?.[0].mainsnak.datavalue?.value
      const movie = claims?.P4947?.[0].mainsnak.datavalue?.value
      if (show) found.set(link, 'tv/' + show)
      else if (movie) found.set(link, 'movie/' + movie)
    }
  }
  return found
}

async function searchTitle({ name, movie, nominations }: Show) {
  const year = nominations[0].year
  for (const term of new Set([name, name.split(':')[0]])) {
    for (const type of movie ? ['tv', 'movie'] : ['tv']) {
      const page = await tmdb<{ results: Listing[] }>('search/' + type, { query: term })
      const matches = (page?.results ?? [])
        .map((t) => ({
          id: type + '/' + t.id,
          title: words(t.title ?? t.name ?? ''),
          started: Number((t.release_date ?? t.first_air_date)?.slice(0, 4)),
          votes: t.vote_count ?? 0,
        }))
        .filter(
          (t) =>
            t.title === words(term) &&
            t.started <= year &&
            t.started >= year - (type === 'movie' || movie ? 12 : 25),
        )
        .sort((a, b) => b.votes - a.votes)
      if (matches.length) return { id: matches[0].id, unsure: matches.length > 1 || term !== name }
    }
  }
}

async function emmys() {
  const categories = ['Drama_Series', 'Comedy_Series', 'Limited_or_Anthology_Series']
  const shows: Show[] = []
  for (const category of categories) {
    const url =
      'https://en.wikipedia.org/w/index.php?action=raw&title=Primetime_Emmy_Award_for_Outstanding_' + category
    const found = emmyShows(await (await fetchOk(url))!.text(), category.startsWith('Limited'))
    const years = new Set(found.map((s) => s.nominations[0].year))
    console.log('Emmys ' + category + ': ' + found.length + ' nominations in ' + years.size + ' years')
    // A name is usually linked only once per table.
    const linked = new Map(found.filter((s) => s.link).map((s) => [s.name, s.link]))
    shows.push(...found.map((s) => ({ ...s, link: s.link ?? linked.get(s.name) })))
  }
  const ids = await wikidataIds([...new Set(shows.flatMap((s) => s.link ?? []))])
  const entries = new Map<string, Entry>()
  const notes = new Set<string>()
  await mapAll(shows, async (show) => {
    const year = show.nominations[0].year
    const label = show.name + ' (' + year + ')'
    let id: string | undefined = corrections[show.name] ?? (show.link && ids.get(show.link))
    if (id && !corrections[show.name]) {
      const item = await tmdb<Listing>(id)
      const started = Number((item?.release_date ?? item?.first_air_date)?.slice(0, 4))
      const title = item?.title ?? item?.name ?? ''
      if (!item || started > year || started < year - 25) {
        notes.add('Rejected ' + label + ' -> ' + id + ' ' + title + ' ' + started)
        id = undefined
      } else if (words(title) !== words(show.name))
        notes.add('Check ' + show.name + ' -> ' + id + ' ' + title + ' ' + started)
    }
    if (!id) {
      const match = await searchTitle(show)
      id = match?.id
      notes.add((!match ? 'Missing ' : match.unsure ? 'Unsure ' : 'Searched ') + label + ' -> ' + id)
    }
    if (id) add(entries, id, show.nominations)
  })
  console.log([...notes].sort().join('\n'))
  return entries
}

// Newest first. Within a year, winners and then the most nominations lead.
function ordered(entries: Map<string, Entry>) {
  return [...entries.values()]
    .map(({ id, nominations }) => {
      const year = Math.max(...nominations.map((n) => n.year))
      const latest = nominations.filter((n) => n.year === year)
      const wins = nominations.filter((n) => n.won).map((n) => n.year)
      return { id, year, won: wins.length ? Math.max(...wins) : 0, count: latest.length }
    })
    .sort(
      (a, b) =>
        b.year - a.year ||
        Number(b.won === b.year) - Number(a.won === a.year) ||
        b.count - a.count ||
        a.id.localeCompare(b.id),
    )
    .map(({ id, year, won }) => [id, year, won])
}

// Rebuild both lists, or only the one named on the command line.
const only = process.argv[2]
if (only && only !== 'oscars' && only !== 'emmys') throw new Error('Choose oscars or emmys.')
const saved: Record<string, unknown[]> = only ? JSON.parse(readFileSync('server/awards.json', 'utf8')) : {}
const lists = {
  oscars: only === 'emmys' ? saved.oscars : ordered(await oscars()),
  emmys: only === 'oscars' ? saved.emmys : ordered(await emmys()),
}
if (lists.oscars.length < 4500 || lists.emmys.length < 350)
  throw new Error('A source looks incomplete. The saved lists were not changed.')
const json = Object.entries(lists).map(
  ([award, list]) =>
    '  ' + JSON.stringify(award) + ': [\n' + list.map((e) => '    ' + JSON.stringify(e)).join(',\n') + '\n  ]',
)
writeFileSync('server/awards.json', '{\n' + json.join(',\n') + '\n}\n')
console.log('Saved ' + lists.oscars.length + ' Oscar and ' + lists.emmys.length + ' Emmy titles.')
