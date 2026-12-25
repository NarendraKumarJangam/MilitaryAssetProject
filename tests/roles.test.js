import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, test } from 'node:test'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))
let api
let apiUrl
let temporaryDirectory

before(async () => {
  temporaryDirectory = await mkdtemp(join(tmpdir(), 'fieldstock-roles-'))
  const port = await new Promise((resolve, reject) => {
    const listener = net.createServer()
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', () => {
      const { port: assignedPort } = listener.address()
      listener.close((error) => error ? reject(error) : resolve(assignedPort))
    })
  })
  apiUrl = `http://127.0.0.1:${port}`
  api = spawn(process.execPath, [join(projectRoot, 'server', 'index.js')], {
    env: {
      ...process.env,
      API_PORT: String(port),
      DB_PATH: join(temporaryDirectory, 'fieldstock.db'),
    },
    stdio: 'ignore',
  })

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (api.exitCode !== null) throw new Error(`API exited before starting (code ${api.exitCode}).`)
    try {
      const response = await fetch(`${apiUrl}/api/health`)
      if (response.ok) return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  throw new Error('API did not become ready for role tests.')
})

after(async () => {
  if (api && api.exitCode === null) {
    const exited = once(api, 'exit')
    api.kill()
    await exited
  }
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true })
})

async function signIn(username, password) {
  const response = await fetch(`${apiUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  assert.equal(response.status, 200, `Expected ${username} to sign in.`)
  return response.headers.get('set-cookie')?.split(';', 1)[0]
}

function request(path, cookie, options = {}) {
  return fetch(`${apiUrl}${path}`, {
    ...options,
    headers: {
      Cookie: cookie,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
}

test('API enforces role permissions and base scope', async () => {
  const admin = await signIn('admin', 'admin123')
  for (const path of [
    '/api/dashboard',
    '/api/assets',
    '/api/audit',
    '/api/activity?scope=all',
    '/api/activity?scope=assignments',
  ]) {
    assert.equal((await request(path, admin)).status, 200, `Admin should access ${path}.`)
  }

  const commander = await signIn('commander', 'commander123')
  const commanderAssets = await request('/api/assets', commander)
  assert.equal(commanderAssets.status, 200)
  const { assets } = await commanderAssets.json()
  assert.ok(assets.length > 0)
  assert.ok(assets.every((asset) => asset.base === 'North Base'))

  for (const path of [
    '/api/dashboard?base=Central%20Base',
    '/api/assets?base=Central%20Base',
    '/api/activity?scope=all&base=Central%20Base',
    '/api/audit?base=Central%20Base',
  ]) {
    assert.equal((await request(path, commander)).status, 403, `Commander should not access another base via ${path}.`)
  }

  const ownBasePurchase = await request('/api/transactions', commander, {
    method: 'POST',
    body: JSON.stringify({
      action: 'Purchase',
      asset: 'Commander test equipment',
      category: 'Power',
      base: 'North Base',
      quantity: 1,
    }),
  })
  assert.equal(ownBasePurchase.status, 201)
  const otherBasePurchase = await request('/api/transactions', commander, {
    method: 'POST',
    body: JSON.stringify({
      action: 'Purchase',
      asset: 'Out-of-scope equipment',
      category: 'Power',
      base: 'Central Base',
      quantity: 1,
    }),
  })
  assert.equal(otherBasePurchase.status, 403)

  const logistics = await signIn('logistics', 'logistics123')
  for (const path of [
    '/api/dashboard',
    '/api/assets',
    '/api/audit',
    '/api/activity?scope=all',
    '/api/activity?scope=assignments',
    '/api/activity?scope=expenditures',
  ]) {
    assert.equal((await request(path, logistics)).status, 403, `Logistics should not access ${path}.`)
  }
  for (const path of ['/api/activity?scope=purchases', '/api/activity?scope=transfers']) {
    assert.equal((await request(path, logistics)).status, 200, `Logistics should access ${path}.`)
  }

  const logisticsPurchase = await request('/api/transactions', logistics, {
    method: 'POST',
    body: JSON.stringify({
      action: 'Purchase',
      asset: 'Logistics test equipment',
      category: 'Medical',
      base: 'West Base',
      quantity: 1,
    }),
  })
  assert.equal(logisticsPurchase.status, 201)

  const logisticsTransfer = await request('/api/transactions', logistics, {
    method: 'POST',
    body: JSON.stringify({
      action: 'Transfer out',
      asset: 'Portable generator',
      category: 'Power',
      base: 'West Base',
      quantity: 1,
    }),
  })
  assert.equal(logisticsTransfer.status, 201)

  const restrictedRecord = await request('/api/transactions', logistics, {
    method: 'POST',
    body: JSON.stringify({
      action: 'Assignment',
      asset: 'Field radio',
      category: 'Communications',
      base: 'North Base',
      quantity: 1,
    }),
  })
  assert.equal(restrictedRecord.status, 403)
})
