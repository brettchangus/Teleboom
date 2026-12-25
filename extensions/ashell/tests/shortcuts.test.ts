import { test } from 'node:test'
import assert from 'node:assert/strict'
import { netflixOnTvUrl, phoneLaunch, shortcutUrl } from '../src/shortcuts.ts'
import { phoneInstallUrl } from '../src/phoneInstall.ts'

test('iPhone buttons pass only validated provider tokens and offer an app fallback', () => {
  const uuid = 'd2ab699b-67da-4906-a7a4-5bc542c953cf'
  for (const [service, tvTarget, token] of [
    ['disney', 'page=play&id=' + uuid, uuid],
    ['hbo', uuid, uuid],
    ['prime', 'B0CN4HV16N', 'B0CN4HV16N'],
    ['prime', 'amzn1.dv.gti.' + uuid, 'amzn1.dv.gti.' + uuid],
    ['apple-tv', 'umc.cmc.3t6dvnnr87zwd4wmvpdx5came', 'umc.cmc.3t6dvnnr87zwd4wmvpdx5came'],
  ]) {
    const link = { url: 'https://example.org/', tvTarget }
    const app = 'ashellmini:' + encodeURIComponent('python3 teleboom.py ' + service)
    assert.deepEqual(phoneLaunch(service, link), {
      url: app + '%20' + token,
      direct: true,
      fallback: app,
    })
    for (const unavailable of [
      undefined,
      { ...link, episode: true },
      { ...link, tvTarget: tvTarget + ';extra' },
      { ...link, tvTarget: 'bad' },
    ]) {
      assert.deepEqual(phoneLaunch(service, unavailable), {
        url: app,
        direct: false,
        fallback: undefined,
      })
    }
  }
  for (const key of ['unknown', 'netflix', 'disney;other', 'youtube-tv', 'kanopy'])
    assert.equal(phoneLaunch(key), undefined)
})

test('phone update only uses local or HTTPS build assets and checks a pinned digest', () => {
  const digest = 'a'.repeat(64)
  const asset = '/assets/teleboom-abcd1234.py'
  const host = 'http://192.168.1.2:4173'
  for (const origin of [host, 'https://example.org']) {
    const update = decodeURIComponent(phoneInstallUrl(origin, asset, digest)!)
    assert.ok(update.includes(origin + asset))
    assert.ok(update.includes(digest))
    assert.ok(update.indexOf('sha256') < update.indexOf('replace(p)'))
    assert.ok(!update.includes('lg-tv.json'))
  }
  for (const url of ['http://example.com', 'https://example.com/other', 'https://other@host']) {
    assert.equal(phoneInstallUrl(url, asset, digest), undefined)
  }
  assert.equal(phoneInstallUrl(host, '//other.example/teleboom.py', digest), undefined)
  assert.equal(phoneInstallUrl(host, asset, 'wrong'), undefined)
})

test('iPhone links run the paired script with only the numeric Netflix title ID', () => {
  for (const id of ['80057281', '70143836']) {
    const url = new URL(
      netflixOnTvUrl({ url: 'https://www.netflix.com/title/' + id, tvTarget: 'ignored' })!,
    )
    assert.equal(url.protocol, 'ashellmini:')
    assert.equal(decodeURIComponent(url.pathname), 'python3 teleboom.py netflix ' + id)
    assert.equal(url.search + url.hash, '')
  }
  assert.equal(netflixOnTvUrl(undefined), undefined)
  assert.equal(
    netflixOnTvUrl({ url: 'https://www.netflix.com/title/80057281', episode: true }),
    undefined,
  )
  for (const suffix of [
    ';other',
    '%20other',
    '&other',
    '\nother',
    '%0Aother',
    '/extra',
    '?x=y',
    '#other',
  ]) {
    assert.equal(netflixOnTvUrl({ url: 'https://netflix.com/title/80057281' + suffix }), undefined)
  }
})

test('Netflix shortcut receives just the numeric ID as text', () => {
  const expected = 'shortcuts://run-shortcut?name=TBNetflix&input=text&text=80057281'
  for (const url of [
    'https://www.netflix.com/title/80057281',
    'https://netflix.com/en-US/title/80057281/',
  ]) {
    assert.equal(shortcutUrl('netflix', { url, tvTarget: 'ignored' }), expected)
  }
})

test('do not pass uncertain or episode links to Shortcuts', () => {
  assert.equal(shortcutUrl('netflix'), undefined)
  assert.equal(
    shortcutUrl('netflix', { url: 'https://www.netflix.com/title/80057281', episode: true }),
    undefined,
  )
  for (const url of [
    'https://www.netflix.com/watch/80057281',
    'https://www.netflix.com/title/80057281?name=Other',
    'https://notnetflix.com/title/80057281',
    'https://www.netflix.com/title/hello',
  ]) {
    assert.equal(shortcutUrl('netflix', { url }), undefined)
    assert.equal(netflixOnTvUrl({ url }), undefined)
  }
})

test('app-only shortcuts have fixed names and never receive title data', () => {
  assert.equal(shortcutUrl('untrusted'), undefined)
  assert.equal(
    shortcutUrl('disney', { url: 'https://disneyplus.com/', tvTarget: 'ignored' }),
    'shortcuts://run-shortcut?name=Teleboom%20Disney%2B',
  )
  for (const key of ['prime', 'apple-tv', 'youtube-tv', 'hbo']) {
    const url = new URL(shortcutUrl(key)!)
    assert.deepEqual([...url.searchParams.keys()], ['name'])
  }
})
