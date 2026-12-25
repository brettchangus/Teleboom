import { isLocalTv } from '../../../src/tvConnection.ts'

// The update is a separate, explicit tap in Settings. Download only a static
// asset from this site, verify it before writing, and never run the download.
export function phoneInstallUrl(origin: string, asset: string, hash: string) {
  const host = new URL(origin)
  if (host.origin !== origin || !/^[a-z0-9.-]+$/.test(host.hostname)) return
  if (host.protocol !== 'https:' && !(host.protocol === 'http:' && isLocalTv(host.hostname))) return
  if (!/^\/(?:assets\/teleboom-[a-zA-Z0-9_-]+|src\/teleboom)\.py$/.test(asset)) return
  if (!/^[a-f0-9]{64}$/.test(hash)) return
  const install = [
    'import hashlib,pathlib,sys,tempfile,urllib.request',
    "p=pathlib.Path('teleboom.py')",
    "p.exists() and b'Local LG webOS remote for a-Shell mini' not in p.read_bytes()[:100] and sys.exit('Unrelated file. Update cancelled.')",
    "d=urllib.request.urlopen('" + origin + asset + "',timeout=15).read(65536)",
    "hashlib.sha256(d).hexdigest()=='" +
      hash +
      "' or sys.exit('Download mismatch. Update cancelled.')",
    "f=tempfile.NamedTemporaryFile(dir='.',delete=False)",
    'f.write(d)',
    'f.close()',
    'pathlib.Path(f.name).replace(p)',
    "print('Teleboom ready. Return to your browser.')",
  ].join('; ')
  return 'ashellmini:' + encodeURIComponent('python3 -c "' + install + '"')
}
