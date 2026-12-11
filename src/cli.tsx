import React from 'react'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {render} from 'ink'
import {App, type Outcome} from './app.js'
import {captureFrames} from './lib/click-map.js'
import {parseArgs} from './lib/args.js'
import {readClipboard} from './lib/clipboard.js'
import {parseLinks} from './lib/batch.js'
import {installGlobalCommandWhenRunViaNpx} from './lib/global-command.js'
import {isProbablyUrl} from './lib/platforms.js'
import {launchDirectory} from './lib/settings.js'
import {updateYtDlp} from './lib/ytdlp.js'

// read at runtime from the shipped package.json so npm version bumps
// can't drift from a hardcoded constant
const VERSION: string = createRequire(import.meta.url)('../package.json').version
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// npx may start the process in a cache folder; keep files relative to where
// the user typed the command. Ctrl+L is the way to pick a different folder.
const launchedFrom = launchDirectory()
if (path.resolve(process.cwd()) !== launchedFrom) process.chdir(launchedFrom)

const HELP = `
  bonk-cli — drop a link. bonk it. premiere won’t flinch.

  Usage
    $ bonk-cli [url ...]
    $ npx bonk-cli [url ...]

  Examples
    $ bonk-cli https://youtu.be/dQw4w9WgXcQ
    $ bonk-cli https://youtube.com/playlist?list=…
    $ bonk-cli https://x.com/user/status/123456
    $ bonk-cli                 (interactive)
    $ bonk-cli --update        (refresh bundled yt-dlp)

  Options
    --theme <mode>  dark (default), light, or purple
    -U, --update    self-update ~/.bonk/bin/yt-dlp (yt-dlp -U)
    -h, --help      this help
    -v, --version   version

  Saves to the folder you launched from as edit-ready H.264/AAC MP4 when possible.
  Playlists: download every clip or pick one, then choose a quality.
  Multiple links: name a batch folder, then choose a quality for all videos.
  Paste one link per line; a new line opens after each paste.
  Click BONK or press Enter when ready. Only multiple links ask for a folder.
  Press Ctrl+L in the app to choose and remember the download folder.
  Needs cookies.txt (cwd or ~/.bonk/cookies.txt).
  yt-dlp under the hood — YouTube, X, IG, Threads, TikTok, and Snapchat.
`

const args = parseArgs(process.argv.slice(2))

// `npx` normally installs packages only in its temporary cache. Promote this
// package to a regular global command on the first interactive npx launch so
// subsequent terminals can start it with either `bonk-cli` or `bonk`.
if (!args.help && !args.version && !args.error) {
  installGlobalCommandWhenRunViaNpx(VERSION, PACKAGE_ROOT)
}

if (args.error) {
  console.error(`bonk: ${args.error}\nTry “bonk --help” for usage.`)
  process.exit(1)
}

if (args.help) {
  console.log(HELP)
  process.exit(0)
}

if (args.version) {
  console.log(VERSION)
  process.exit(0)
}

if (args.update) {
  try {
    const result = await updateYtDlp(message => {
      process.stderr.write(`${message}\n`)
    })
    const action = result.installed ? 'installed' : 'updated'
    console.log(`✓ yt-dlp ${action} → ${result.version}`)
    console.log(`  ${result.path}`)
    process.exit(0)
  } catch (error) {
    console.error(`bonk: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

const initialUrl = args.initialUrl
const initialThemeMode = args.themeMode ?? 'dark'

const isTTY = Boolean(process.stdout.isTTY)

// no url given — offer the clipboard url (⇥ to paste) when it already holds one
let clipboardUrl: string | undefined
if (!initialUrl && isTTY) {
  const clipped = readClipboard().trim()
  try {
    clipboardUrl = parseLinks(clipped).join(' ')
  } catch {
    // Only offer clipboard contents when every item is a valid media URL.
  }
}
const enterAltScreen = () => process.stdout.write('\x1b[?1049h\x1b[H')
// also switch mouse tracking off — a crash can skip React effect cleanup
const leaveAltScreen = () => process.stdout.write('\x1b[?1006l\x1b[?1000l\x1b[?1049l')

if (isTTY) {
  enterAltScreen()
  process.on('exit', leaveAltScreen)
  // restore the terminal BEFORE a crash prints, or the stack trace is
  // wiped along with the alternate screen and the event loop quits
  for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
    process.on(event, (error: unknown) => {
      leaveAltScreen()
      console.error(error)
      process.exit(1)
    })
  }
}

let outcome: Outcome = {}
const {waitUntilExit} = render(
  <App
    initialUrl={initialUrl}
    clipboardUrl={clipboardUrl}
    initialThemeMode={initialThemeMode}
    onOutcome={result => (outcome = result)}
  />,
  // keep a copy of every frame so clicks can be hit-tested against it
  {stdout: captureFrames(process.stdout)},
)

await waitUntilExit()

if (isTTY) leaveAltScreen()
if (outcome.filepath) {
  console.log(`✓ bonked · ${outcome.filepath}`)
}
