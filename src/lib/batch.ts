import fs from 'node:fs'
import path from 'node:path'
import {isProbablyUrl} from './platforms.js'

export function parseLinks(value: string): string[] {
  const links = value.trim().split(/\s+/).filter(Boolean)
  if (!links.length || links.some(link => !isProbablyUrl(link))) {
    throw new Error('enter full http:// or https:// links separated by spaces or newlines')
  }
  return links
}

export function createBatchDirectory(parent: string, value: string): string {
  const name = value.trim()
  if (!name || name === '.' || name === '..' || /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name) || /[. ]$/.test(name)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('enter a folder name without path separators or special characters')
  }
  fs.mkdirSync(parent, {recursive: true})
  const directory = path.join(parent, name)
  try {
    fs.mkdirSync(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('that folder already exists — choose a new name for this batch')
    }
    throw error
  }
  return directory
}
