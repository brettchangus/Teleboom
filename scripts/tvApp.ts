// Prepares the LG TV app in dist-tv/app with this PC's home address, or the
// https address of Teleboom online. LG's command line tool then packages and
// installs it. See the README.
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { homeAdapter } from '../server/network.ts'

const [, , address] = process.argv
const home = address?.startsWith('https://')
  ? new URL(address).origin
  : 'http://' + homeAdapter(address, 'tv-app').host + ':' + (process.env.PORT || 4173)
const folder = 'dist-tv/app'
cpSync('webos', folder, { recursive: true })
const page = folder + '/index.html'
writeFileSync(page, readFileSync(page, 'utf8').replace('__TELEBOOM_HOME__', home))
console.log('Ready in ' + folder + '. The TV will open ' + home)
