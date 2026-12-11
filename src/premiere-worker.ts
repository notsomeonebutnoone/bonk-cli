import {createInterface} from 'node:readline'
import {PremiereSession} from './lib/premiere-session.js'
import {loadHistory} from './lib/history.js'
import {loadDownloadDirectory, saveDownloadDirectory} from './lib/settings.js'
import {readClipboard} from './lib/clipboard.js'
import {ensurePackagedRuntime} from './lib/premiere-runtime.js'

const lines = createInterface({input: process.stdin})
const emit = (event: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(event)}\n`)
const session = new PremiereSession(emit)
let running = false
let closing = false
const close = async () => {
  closing = true
  session.controller.abort()
  if (running) return
  await session.dispose()
  lines.close()
  process.stdin.destroy()
}
process.on('SIGTERM', () => void close())
process.on('SIGINT', () => void close())
lines.on('close', () => { if (!closing) void close() })
emit({type: 'ready', history: loadHistory(), outDir: loadDownloadDirectory()})
lines.on('line', line => {
  if (line === 'cancel') { void close(); return }
  if (closing) return
  if (running) { emit({type: 'error', message: 'Wait for the current operation to finish.'}); return }
  running = true
  void (async () => {
    try {
      const request = JSON.parse(line)
      switch (request.action) {
        case 'start': await session.start(request.urls, request.outDir, request.batchName); break
        case 'select': await session.select(request.index); break
        case 'download':
          await ensurePackagedRuntime(message => emit({type: 'status', message}), session.controller.signal)
          await session.download(request.index)
          break
        case 'back': session.back(); break
        case 'folder': {
          const outDir = saveDownloadDirectory(request.path)
          if (request.updateSession) session.setDirectory(outDir)
          emit({type: 'folder', outDir})
          break
        }
        case 'clipboard': emit({type: 'clipboard', text: readClipboard()}); break
        default: throw new Error('Unknown panel command.')
      }
    } catch (error) {
      if (!closing) emit({type: 'error', message: error instanceof Error ? error.message : String(error)})
    } finally {
      running = false
      if (closing) await close()
    }
  })()
})
