import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bonk-license-'))
process.env.HOME = home
process.env.USERPROFILE = home
const {activateLicense, checkLicense, OFFLINE_GRACE_MS} = await import('./license.js')

const reply = (body: object) => (async () => new Response(JSON.stringify(body))) as typeof fetch
const offline = (async () => { throw new Error('offline') }) as typeof fetch
const PRODUCT = 42

test('activates a key for this product and remembers it', async () => {
  const result = await activateLicense(' KEY-1 ', PRODUCT,
    reply({activated: true, instance: {id: 'inst'}, license_key: {status: 'active'}, meta: {product_id: PRODUCT}}), 1000)
  assert.equal(result.ok, true)
  assert.equal((await checkLicense(PRODUCT, reply({valid: true, license_key: {status: 'active'}, meta: {product_id: PRODUCT}}), 2000)).ok, true)
})

test('rejects keys for another product, and disabled keys', async () => {
  const other = await activateLicense('KEY-2', PRODUCT, reply({activated: true, instance: {id: 'x'}, meta: {product_id: 7}}))
  assert.deepEqual(other, {ok: false, reason: 'This key is for a different product.'})
  const disabled = await checkLicense(PRODUCT, reply({valid: false, error: 'license_key disabled'}), 3000)
  assert.equal(disabled.ok, false)
})

test('works offline inside the grace window only', async () => {
  await activateLicense('KEY-3', PRODUCT,
    reply({activated: true, instance: {id: 'inst'}, license_key: {status: 'active'}, meta: {product_id: PRODUCT}}), 0)
  assert.equal((await checkLicense(PRODUCT, offline, OFFLINE_GRACE_MS - 1)).ok, true)
  assert.equal((await checkLicense(PRODUCT, offline, OFFLINE_GRACE_MS + 1)).ok, false)
})
