// Prepares the LG TV app in dist-tv/app with this PC's home address. LG's
// command line tool then packages and installs it. See the README.
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { homeAdapter } from '../server/network.ts'

const home = 'http://' + homeAdapter(process.argv[2], 'tv-app').host + ':' + (process.env.PORT || 4173)
const folder = 'dist-tv/app'
cpSync('webos', folder, { recursive: true })
const page = folder + '/index.html'
writeFileSync(page, readFileSync(page, 'utf8').replace('__TELEBOOM_HOME__', home))
console.log('Ready in ' + folder + '. The TV will open ' + home)
