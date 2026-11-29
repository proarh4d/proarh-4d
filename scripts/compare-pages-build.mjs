import { createHash } from 'node:crypto'
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'

const output = resolve('dist')
const marker = 'assets/catalog-release.json'
const liveMarker = 'https://proarh4d.com/' + marker

const paths = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => relative(output, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .filter(path => path !== marker)
  .sort()

if (!paths.includes('index.html') || !paths.includes('sitemap.xml')) {
  throw new Error('Build output is incomplete')
}

const hash = createHash('sha256')
for (const path of paths) {
  const bytes = await readFile(join(output, path))
  hash.update(JSON.stringify([path, createHash('sha256').update(bytes).digest('hex')]) + '\n')
}
const fingerprint = hash.digest('hex')

const current = await fetch(liveMarker, {
  cache: 'no-store',
  signal: AbortSignal.timeout(20_000),
})
let publishedFingerprint
if (current.ok) {
  const live = await current.json()
  if (typeof live.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(live.fingerprint)) {
    throw new Error('The live site returned an invalid catalog fingerprint')
  }
  publishedFingerprint = live.fingerprint
} else if (current.status !== 404) {
  throw new Error('Unable to check the live catalog version: HTTP ' + current.status)
}

await writeFile(join(output, marker), JSON.stringify({ fingerprint }) + '\n')
const changed = fingerprint !== publishedFingerprint
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, 'changed=' + changed + '\n')
}
console.log(changed ? 'The generated site differs from the published version.' : 'The published site already matches the generated version.')

