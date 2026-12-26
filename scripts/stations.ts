// Rebuilds server/stations.json: each local ABC, CBS, Fox and NBC station with
// its city, plus the middle of each ZIP code area. Run npm run stations when
// stations change networks, then review the printed notes.
import { writeFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const headers = { 'User-Agent': 'Teleboom/1.0' }
async function load(url: string) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(url + ' returned ' + response.status)
  return response
}
const wiki = async (params: Record<string, string>) =>
  (
    await load(
      'https://en.wikipedia.org/w/api.php?' +
        new URLSearchParams({ format: 'json', formatversion: '2', redirects: '1', ...params }),
    )
  ).json()

const text = (html: string) =>
  html
    .replace(/<(sup|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replaceAll('&amp;', '&')
    // Footnote marks.
    .replace(/[*†‡§¶]+/g, '')
    .trim()

// Reads a table's cells, repeating the ones that span several rows.
function cells(table: string) {
  const spans: { html: string; left: number }[] = []
  return table
    .split(/<tr[^>]*>/)
    .slice(1)
    .map((row) => {
      const found = [...row.matchAll(/<t[dh]([^>]*)>([\s\S]*?)(?=<t[dh][\s>]|<\/tr>|$)/g)]
      const line: string[] = []
      while (found.length || (spans[line.length]?.left ?? 0) > 0) {
        const span = spans[line.length]
        if (span?.left > 0) {
          span.left--
          line.push(span.html)
          continue
        }
        const [, attributes, html] = found.shift()!
        spans[line.length] = { html, left: Number(attributes.match(/rowspan="(\d+)/)?.[1] ?? 1) - 1 }
        line.push(html)
      }
      return line
    })
}

type Row = { network: string; page: string; place: string; call: string; channel: string }
async function affiliates(network: string): Promise<Row[]> {
  const { parse } = await wiki({
    action: 'parse',
    prop: 'text',
    page: 'List of ' + network + ' television affiliates (table)',
  })
  const tables: string[] = parse.text.match(/<table class="wikitable[\s\S]*?<\/table>/g) ?? []
  return tables.flatMap((table) => {
    const [head, ...rows] = cells(table)
    if (!head?.[0] || !/market/i.test(head[0])) return []
    return rows
      .filter((row) => row.length > 3)
      .map((row) => ({
        network,
        page: text(row[0].match(/<a [^>]*title="([^"]+)"/)?.[1] ?? ''),
        place: text(row[0]) + ', ' + text(row[1]),
        call: text(row[2]),
        channel: text(row[3]),
      }))
  })
}

const networks = ['ABC', 'CBS', 'Fox', 'NBC']
const [listed, guide, zipFile] = await Promise.all([
  Promise.all(networks.map(affiliates)).then((lists) => lists.flat()),
  load('https://epgshare01.online/epgshare01/epg_ripper_US_LOCALS1.txt').then((r) => r.text()),
  load(
    'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_zcta_national.zip',
  ).then(async (r) => Buffer.from(await r.arrayBuffer())),
])
const ids = new Set([...guide.matchAll(/^(\S+)\.us_locals1\s*$/gm)].map((m) => m[1]))

// 5.2 is the station's second channel, listed in the guide as KALB-DT2.
function guideId({ call, channel }: Row) {
  const base = call.match(/^[KW](?:\d{2}[A-Z]{2}|[A-Z]{2,3})/)?.[0]
  const sub = Number(channel.match(/^\d+\.(\d+)/)?.[1] ?? 1)
  return ['-DT', '-LD', '-CD', '-D']
    .map((kind) => base + kind + (sub > 1 ? sub : ''))
    .find((id) => ids.has(id))
}

// Cities whose articles don't return a location.
const corrections: Record<string, [number, number]> = {
  'Des Moines, Iowa': [41.59, -93.62],
  'Lynchburg, Virginia': [37.41, -79.14],
  'Minot, North Dakota': [48.23, -101.3],
  'Pasco, Washington': [46.24, -119.1],
}
const places = new Map<string, [number, number]>()
const pages = [...new Set(listed.map((row) => row.page).filter(Boolean))]
for (let i = 0; i < pages.length; i += 50) {
  const { query } = await wiki({
    action: 'query',
    prop: 'coordinates',
    colimit: '500',
    titles: pages.slice(i, i + 50).join('|'),
  })
  const moved = new Map<string, string>(
    [...(query.normalized ?? []), ...(query.redirects ?? [])].map((m) => [m.from, m.to]),
  )
  const found = new Map<string, { lat: number; lon: number }>(
    query.pages.flatMap((p: { title: string; coordinates?: { lat: number; lon: number }[] }) =>
      p.coordinates ? [[p.title, p.coordinates[0]]] : [],
    ),
  )
  for (const page of pages.slice(i, i + 50)) {
    let title = page
    for (let hops = 0; hops < 3 && moved.has(title); hops++) title = moved.get(title)!
    const at = found.get(title)
    if (at) places.set(page, [Number(at.lat.toFixed(2)), Number(at.lon.toFixed(2))])
  }
}

const skipped: string[] = []
const stations = listed.flatMap((row) => {
  const name = row.call + (/\.[2-9]/.test(row.channel) ? ' ' + row.channel : '')
  const id = guideId(row)
  const at = places.get(row.page) ?? corrections[row.place]
  if (!id || !at)
    skipped.push([row.network, name, row.place, at ? 'not in guide' : 'no location'].join(' '))
  // Keep stations the guide lacks, so their area doesn't get another city's.
  return at ? [[row.network, id ?? row.network + ' ' + name, name, row.place, ...at]] : []
})

// The Census file holds a single compressed text file.
const start = 30 + zipFile.readUInt16LE(26) + zipFile.readUInt16LE(28)
const lines = inflateRawSync(zipFile.subarray(start)).toString('utf8').trim().split(/\r?\n/)
const split = lines[0].includes('|') ? '|' : '\t'
const columns = lines[0].split(split).map((name) => name.trim())
const zips: Record<string, [number, number]> = {}
for (const line of lines.slice(1)) {
  const cell = line.split(split)
  const number = (name: string) => Number(Number(cell[columns.indexOf(name)]).toFixed(2))
  zips[cell[columns.indexOf('GEOID')].trim()] = [number('INTPTLAT'), number('INTPTLONG')]
}
if (stations.length < 900 || Object.keys(zips).length < 30_000)
  throw new Error('A source changed: ' + stations.length + ' stations, ' + Object.keys(zips).length + ' ZIP codes.')
writeFileSync(process.argv[2] ?? 'server/stations.json', JSON.stringify({ stations, zips }) + '\n')
console.log(stations.length + ' stations, ' + Object.keys(zips).length + ' ZIP codes. Check:')
console.log(skipped.join('\n'))
