// Publishes the GitHub release for a new Orbit version as soon as the Microsoft Store serves it.
// The in-app "Update ready" notice reads this repository's latest release, so users hear about an
// update only once they can actually get it.
//
// To queue a release: add .github/upcoming/<version>.md (for example 1.2.0.md) with the bullet list
// of what's new. When the Store's version passes the latest release here, this script:
//   1. publishes release v<version> with those notes (marked Latest),
//   2. adds the notes to CHANGELOG.md, and removes the upcoming file.
// If the Store has a newer version but no notes are waiting, the run fails so the owner is emailed.
//
// DRY_RUN=1 prints what would happen. STORE_VERSION=x.y.z pretends the Store serves that version.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'

const STORE_ID = '9P1X7Z29ZR6L'
const STORE_URL = `https://apps.microsoft.com/detail/${STORE_ID}`
const CHANGELOG_URL = 'https://orbit-official-website.vercel.app/changelog'
const MARKETS = ['US', 'IN', 'GB', 'DE']
const DRY = process.env.DRY_RUN === '1'

const parse = (v) => v.replace(/^v/, '').split('.').map(Number)
const newer = (a, b) => {
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

/** The highest version the Store serves in any of a few markets (a rollout can reach some first). */
async function storeVersion() {
  if (process.env.STORE_VERSION) return process.env.STORE_VERSION
  let best = null
  for (const market of MARKETS) {
    try {
      const res = await fetch(`https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${STORE_ID}&market=${market}&languages=en-us`)
      if (!res.ok) continue
      const text = await res.text()
      for (const m of text.matchAll(/"PackageFullName":"[^"_]+_(\d+\.\d+\.\d+)\.\d+_/g)) if (!best || newer(m[1], best)) best = m[1]
    } catch {
      /* try the next market */
    }
  }
  return best
}

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()
const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

async function main() {
  const live = await storeVersion()
  if (!live) throw new Error('The Microsoft Store catalog gave no version.')
  const latest = gh(['release', 'view', '--json', 'tagName', '--jq', '.tagName']).replace(/^v/, '')
  console.log(`Store serves ${live}; latest release is ${latest}.`)
  if (!newer(live, latest)) return console.log('Nothing new to publish.')

  const file = `.github/upcoming/${live}.md`
  if (!existsSync(file)) throw new Error(`Orbit ${live} is live in the Store, but ${file} is missing. Add the release notes there.`)
  const notes = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim()

  const body = `${notes}\n\nOrbit updates itself: open **Settings › About** and choose **Update now**, or wait for the "Update ready" note on the wheel. Full changelog: ${CHANGELOG_URL}#v${live.replace(/\./g, '-')}\n\n[Get Orbit from the Microsoft Store](${STORE_URL})\n`

  // CHANGELOG.md: newest first, after the introduction. Headings in the notes go one level down.
  const log = readFileSync('CHANGELOG.md', 'utf8')
  const eol = log.includes('\r\n') ? '\r\n' : '\n'
  const section = `## ${live}\n\n${notes.replace(/^## /gm, '### ')}\n\n`.replace(/\n/g, eol)
  const at = log.search(/^## /m)
  const nextLog = at < 0 ? log + eol + section : log.slice(0, at) + section + log.slice(at)

  if (DRY) {
    console.log(`--- would publish v${live} ---\n${body}--- CHANGELOG.md would start ---\n${nextLog.slice(0, 600)}`)
    return
  }
  writeFileSync('release-body.md', body)
  gh(['release', 'create', `v${live}`, '--title', `Orbit ${live}`, '--notes-file', 'release-body.md', '--latest', '--target', git(['rev-parse', 'HEAD'])])
  unlinkSync('release-body.md')
  console.log(`Published v${live}.`)

  writeFileSync('CHANGELOG.md', nextLog)
  unlinkSync(file)
  git(['add', '-A', 'CHANGELOG.md', file])
  git(['commit', '-m', `Orbit ${live} is live: release notes in the changelog`])
  git(['push'])
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
