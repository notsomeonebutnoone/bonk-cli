import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * License-key check for paid Premiere builds. Not wired into the panel yet:
 * packaged builds turn it on with `"licensing": {"productId": ...}` in config.json.
 *
 * Talks to Lemon Squeezy's public License API (no secret key ships in the app).
 * Swap `activate`/`validate` for another seller's API if you pick one.
 */
export type LicenseState = {key: string; instanceId: string; productId: number; checkedAt: number}
export type LicenseResult = {ok: true; state: LicenseState} | {ok: false; reason: string}

const API = 'https://api.lemonsqueezy.com/v1/licenses'
/** Works offline this long after the last good check, so a flaky connection never locks an editor out mid-job. */
export const OFFLINE_GRACE_MS = 14 * 24 * 60 * 60 * 1000
export const licenseFile = () => path.join(os.homedir(), '.bonk', 'license.json')

type Fetch = typeof fetch
type ApiReply = {
  activated?: boolean; valid?: boolean; error?: string | null
  license_key?: {status?: string}; instance?: {id?: string} | null; meta?: {product_id?: number}
}

async function call(endpoint: 'activate' | 'validate', body: Record<string, string>, fetchApi: Fetch): Promise<ApiReply> {
  const response = await fetchApi(`${API}/${endpoint}`, {
    method: 'POST',
    headers: {Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams(body),
  })
  return await response.json() as ApiReply
}

function refuse(reply: ApiReply, productId: number): string | null {
  if (reply.meta?.product_id !== productId) return 'This key is for a different product.'
  if (reply.license_key?.status && !['active', 'inactive'].includes(reply.license_key.status)) {
    return `This key is ${reply.license_key.status}.`
  }
  return null
}

/** First run: bind the key to this machine. */
export async function activateLicense(key: string, productId: number, fetchApi: Fetch = fetch, now = Date.now()): Promise<LicenseResult> {
  const trimmed = key.trim()
  if (!trimmed) return {ok: false, reason: 'Paste the license key from your receipt.'}
  let reply: ApiReply
  try { reply = await call('activate', {license_key: trimmed, instance_name: os.hostname()}, fetchApi) }
  catch { return {ok: false, reason: 'Could not reach the license server. Check your connection and retry.'} }
  if (!reply.activated || !reply.instance?.id) return {ok: false, reason: reply.error || 'That key did not activate.'}
  const problem = refuse(reply, productId)
  if (problem) return {ok: false, reason: problem}
  const state = {key: trimmed, instanceId: reply.instance.id, productId, checkedAt: now}
  await saveLicense(state)
  return {ok: true, state}
}

/** Every launch: re-check online, fall back to the saved result inside the grace window. */
export async function checkLicense(productId: number, fetchApi: Fetch = fetch, now = Date.now()): Promise<LicenseResult> {
  const state = await loadLicense()
  if (!state || state.productId !== productId) return {ok: false, reason: 'Enter your license key to unlock Bonk.'}
  let reply: ApiReply
  try { reply = await call('validate', {license_key: state.key, instance_id: state.instanceId}, fetchApi) }
  catch {
    return now - state.checkedAt < OFFLINE_GRACE_MS
      ? {ok: true, state}
      : {ok: false, reason: 'Connect to the internet once to re-check your license.'}
  }
  const problem = reply.valid ? refuse(reply, productId) : reply.error || 'This license is no longer valid.'
  if (problem) return {ok: false, reason: problem}
  const fresh = {...state, checkedAt: now}
  await saveLicense(fresh)
  return {ok: true, state: fresh}
}

async function loadLicense(): Promise<LicenseState | null> {
  try { return JSON.parse(await fs.readFile(licenseFile(), 'utf8')) as LicenseState } catch { return null }
}
async function saveLicense(state: LicenseState): Promise<void> {
  await fs.mkdir(path.dirname(licenseFile()), {recursive: true})
  await fs.writeFile(licenseFile(), JSON.stringify(state), {mode: 0o600})
}
