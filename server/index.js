import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'

const app = express()
const port = Number(process.env.API_PORT || 3001)
const databasePath = process.env.DB_PATH || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'fieldstock.db')
const sessionCookie = 'fieldstock_session'
const sessionDurationMs = 8 * 60 * 60 * 1000
const categories = ['Vehicles', 'Communications', 'Power', 'Medical']
const fullActions = ['Purchase', 'Transfer in', 'Transfer out', 'Assignment', 'Expenditure']
const logisticsActions = ['Purchase', 'Transfer in', 'Transfer out']

mkdirSync(dirname(databasePath), { recursive: true })
const db = new DatabaseSync(databasePath)
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS bases (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('Admin', 'Base Commander', 'Logistics Officer')),
    base_id INTEGER REFERENCES bases(id)
  );
  CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    base_id INTEGER NOT NULL REFERENCES bases(id),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    status TEXT NOT NULL DEFAULT 'Available',
    UNIQUE (name, base_id)
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    action TEXT NOT NULL,
    asset_id INTEGER NOT NULL REFERENCES assets(id),
    base_id INTEGER NOT NULL REFERENCES bases(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    status TEXT NOT NULL DEFAULT 'Completed',
    user_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    base_id INTEGER REFERENCES bases(id),
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`)

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password, storedHash) {
  const [salt, hash] = storedHash.split(':')
  const candidate = scryptSync(password, salt, 64)
  const expected = Buffer.from(hash, 'hex')
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}

function seedDemoData() {
  const insertBase = db.prepare('INSERT OR IGNORE INTO bases (name) VALUES (?)')
  for (const name of ['North Base', 'Central Base', 'West Base', 'South Base']) insertBase.run(name)

  const baseId = (name) => db.prepare('SELECT id FROM bases WHERE name = ?').get(name).id
  const seedUser = db.prepare('INSERT OR IGNORE INTO users (username, password_hash, role, base_id) VALUES (?, ?, ?, ?)')
  seedUser.run('admin', hashPassword('admin123'), 'Admin', null)
  seedUser.run('commander', hashPassword('commander123'), 'Base Commander', baseId('North Base'))
  seedUser.run('logistics', hashPassword('logistics123'), 'Logistics Officer', null)

  const seedAsset = db.prepare('INSERT OR IGNORE INTO assets (code, name, category, base_id, quantity, status) VALUES (?, ?, ?, ?, ?, ?)')
  const samples = [
    ['VEH-2048', 'Utility vehicle', 'Vehicles', 'North Base', 18, 'Available'],
    ['COM-1082', 'Field radio', 'Communications', 'Central Base', 64, 'Assigned'],
    ['PWR-0317', 'Portable generator', 'Power', 'West Base', 12, 'Available'],
    ['MED-4401', 'Medical kit', 'Medical', 'North Base', 37, 'Available'],
    ['VEH-2053', 'All-terrain vehicle', 'Vehicles', 'South Base', 9, 'Maintenance'],
    ['MED-4402', 'Medical kit', 'Medical', 'West Base', 25, 'Available'],
  ]
  for (const [code, name, category, base, quantity, status] of samples) {
    seedAsset.run(code, name, category, baseId(base), quantity, status)
  }

  const sampleTransactions = [
    ['TX-08241', 'Transfer in', 'Field radio', 'Central Base', 12, 'admin', 'Today, 10:42 AM'],
    ['TX-08240', 'Assignment', 'Utility vehicle', 'North Base', 2, 'commander', 'Today, 09:18 AM'],
    ['TX-08239', 'Purchase', 'Medical kit', 'West Base', 25, 'logistics', 'Yesterday, 03:26 PM'],
    ['TX-08238', 'Transfer out', 'Portable generator', 'West Base', 1, 'logistics', 'Yesterday, 11:05 AM'],
  ]
  const seedTransaction = db.prepare(`
    INSERT OR IGNORE INTO transactions (code, action, asset_id, base_id, quantity, user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  for (const [code, action, name, base, quantity, username, date] of sampleTransactions) {
    const asset = db.prepare('SELECT id FROM assets WHERE name = ? AND base_id = ?').get(name, baseId(base))
    const user = db.prepare('SELECT id FROM users WHERE username = ?').get(username)
    seedTransaction.run(code, action, asset.id, baseId(base), quantity, user.id, date)
  }
}

seedDemoData()
app.disable('x-powered-by')
app.use(express.json({ limit: '32kb' }))

function sendError(res, status, message) {
  return res.status(status).json({ error: message })
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const separator = part.indexOf('=')
    return separator < 0
      ? ['', '']
      : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()]
  }).filter(([name]) => name))
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex')
}

function authenticate(req, res, next) {
  const token = parseCookies(req.headers.cookie)[sessionCookie]
  if (!token) return sendError(res, 401, 'Sign in is required.')

  const session = db.prepare(`
    SELECT users.id, users.username, users.role, users.base_id, bases.name AS base_name, sessions.expires_at
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    LEFT JOIN bases ON bases.id = users.base_id
    WHERE sessions.token_hash = ?
  `).get(tokenDigest(token))

  if (!session || session.expires_at <= Date.now()) {
    if (session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenDigest(token))
    return sendError(res, 401, 'Session expired. Sign in again.')
  }

  req.user = session
  next()
}

function requirePageAccess(page) {
  return (req, res, next) => {
    if (req.user.role === 'Logistics Officer' && !['purchases', 'transfers'].includes(page)) {
      return sendError(res, 403, 'Your role cannot access this page.')
    }
    next()
  }
}

function resolveBase(req, res) {
  const requestedName = req.query.base
  if (req.user.role === 'Base Commander') {
    if (requestedName && requestedName !== req.user.base_name) {
      sendError(res, 403, 'You can only access your assigned base.')
      return undefined
    }
    return req.user.base_id
  }
  if (!requestedName || requestedName === 'All bases') return null
  const base = db.prepare('SELECT id FROM bases WHERE name = ?').get(requestedName)
  if (!base) {
    sendError(res, 400, 'Unknown base.')
    return undefined
  }
  return base.id
}

app.get('/api', (req, res) => {
  res.json({
    name: 'Fieldstock API',
    version: '1.0',
    health: 'GET /api/health',
    authentication: ['POST /api/login', 'GET /api/session', 'POST /api/logout'],
    resources: ['GET /api/dashboard', 'GET /api/assets', 'GET /api/activity', 'GET /api/audit', 'POST /api/transactions'],
    note: 'Sign in first. Role and base access are checked by the API.',
  })
})

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'Fieldstock API' })
})

app.post('/api/login', (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim() : ''
  const password = typeof req.body.password === 'string' ? req.body.password : ''
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username)

  if (!user || !verifyPassword(password, user.password_hash)) {
    return sendError(res, 401, 'Username or password is incorrect.')
  }

  const token = randomBytes(32).toString('hex')
  const expiresAt = Date.now() + sessionDurationMs
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(tokenDigest(token), user.id, expiresAt)
  db.prepare(`
    INSERT INTO audit_events (user_id, base_id, action, target, details, created_at)
    VALUES (?, ?, 'Sign in', 'session', 'User signed in.', ?)
  `).run(user.id, user.base_id, new Date().toISOString())

  res.setHeader('Set-Cookie', `${sessionCookie}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(sessionDurationMs / 1000)}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
  res.json({
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      base: user.base_id ? db.prepare('SELECT name FROM bases WHERE id = ?').get(user.base_id).name : null,
    },
  })
})

app.get('/api/session', authenticate, (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      username: req.user.username,
      role: req.user.role,
      base: req.user.base_name,
    },
  })
})

app.post('/api/logout', authenticate, (req, res) => {
  const token = parseCookies(req.headers.cookie)[sessionCookie]
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenDigest(token))
  db.prepare(`
    INSERT INTO audit_events (user_id, base_id, action, target, details, created_at)
    VALUES (?, ?, 'Sign out', 'session', 'User signed out.', ?)
  `).run(req.user.id, req.user.base_id, new Date().toISOString())
  res.setHeader('Set-Cookie', `${sessionCookie}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
  res.status(204).end()
})

app.get('/api/dashboard', authenticate, requirePageAccess('overview'), (req, res) => {
  const base = resolveBase(req, res)
  if (base === undefined) return
  const baseFilter = base === null ? '' : 'WHERE base_id = ?'
  const args = base === null ? [] : [base]
  const balance = db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS total FROM assets ${baseFilter}`).get(...args).total
  const movementFilter = base === null ? '' : 'WHERE base_id = ?'
  const movementArgs = base === null ? [] : [base]
  const movements = db.prepare(`
    SELECT action, COALESCE(SUM(quantity), 0) AS quantity
    FROM transactions ${movementFilter}
    GROUP BY action
  `).all(...movementArgs)
  const movementTotals = Object.fromEntries(movements.map((item) => [item.action, item.quantity]))
  const inbound = (movementTotals.Purchase || 0) + (movementTotals['Transfer in'] || 0)
  const outbound = (movementTotals['Transfer out'] || 0) + (movementTotals.Assignment || 0) + (movementTotals.Expenditure || 0)
  const assigned = movementTotals.Assignment || 0
  const expended = movementTotals.Expenditure || 0
  const net = inbound - outbound
  const bases = db.prepare(`
    SELECT bases.name, COALESCE(SUM(assets.quantity), 0) AS quantity
    FROM bases LEFT JOIN assets ON assets.base_id = bases.id
    ${base === null ? '' : 'WHERE bases.id = ?'}
    GROUP BY bases.id ORDER BY bases.name
  `).all(...args)

  res.json({
    openingBalance: balance - net,
    closingBalance: balance,
    netMovement: net,
    inbound,
    outbound,
    assigned,
    assignedPercent: balance ? Math.round((assigned / balance) * 100) : 0,
    expended,
    bases,
  })
})

app.get('/api/assets', authenticate, requirePageAccess('inventory'), (req, res) => {
  const base = resolveBase(req, res)
  if (base === undefined) return
  const clauses = []
  const params = []
  if (base !== null) {
    clauses.push('assets.base_id = ?')
    params.push(base)
  }
  if (req.query.category && req.query.category !== 'All equipment') {
    if (!categories.includes(req.query.category)) return sendError(res, 400, 'Unknown equipment category.')
    clauses.push('assets.category = ?')
    params.push(req.query.category)
  }
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    clauses.push('(assets.name LIKE ? OR assets.code LIKE ?)')
    params.push(`%${req.query.search.trim()}%`, `%${req.query.search.trim()}%`)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const assets = db.prepare(`
    SELECT assets.code, assets.name, assets.category, bases.name AS base, assets.quantity, assets.status
    FROM assets JOIN bases ON bases.id = assets.base_id ${where}
    ORDER BY assets.name, bases.name
  `).all(...params)
  res.json({ assets })
})

app.get('/api/activity', authenticate, (req, res) => {
  const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all'
  if (!['all', 'purchases', 'transfers', 'assignments', 'expenditures'].includes(scope)) {
    return sendError(res, 400, 'Unknown activity scope.')
  }
  if (req.user.role === 'Logistics Officer' && !['purchases', 'transfers'].includes(scope)) {
    return sendError(res, 403, 'Your role can only view purchases and transfers.')
  }
  if (scope === 'all') {
    if (req.user.role === 'Logistics Officer') return sendError(res, 403, 'Choose purchases or transfers.')
    if (req.user.role === 'Base Commander' && req.query.base && req.query.base !== req.user.base_name) {
      return sendError(res, 403, 'You can only access your assigned base.')
    }
  }
  const base = resolveBase(req, res)
  if (base === undefined) return
  const clauses = []
  const params = []
  if (base !== null) {
    clauses.push('transactions.base_id = ?')
    params.push(base)
  }
  if (scope === 'purchases') clauses.push(`transactions.action = 'Purchase'`)
  if (scope === 'transfers') clauses.push(`transactions.action IN ('Transfer in', 'Transfer out')`)
  if (scope === 'assignments') clauses.push(`transactions.action = 'Assignment'`)
  if (scope === 'expenditures') clauses.push(`transactions.action = 'Expenditure'`)
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    clauses.push('(transactions.code LIKE ? OR assets.name LIKE ? OR bases.name LIKE ?)')
    const term = `%${req.query.search.trim()}%`
    params.push(term, term, term)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const activity = db.prepare(`
    SELECT transactions.code AS id, transactions.action, assets.name AS asset, bases.name AS base,
      transactions.quantity, transactions.created_at AS date, transactions.status
    FROM transactions
    JOIN assets ON assets.id = transactions.asset_id
    JOIN bases ON bases.id = transactions.base_id
    ${where}
    ORDER BY transactions.id DESC LIMIT 100
  `).all(...params).map((item) => ({
    ...item,
    quantity: ['Transfer out', 'Assignment', 'Expenditure'].includes(item.action) ? `−${item.quantity}` : `+${item.quantity}`,
  }))
  res.json({ activity })
})

app.get('/api/audit', authenticate, requirePageAccess('audit'), (req, res) => {
  const base = resolveBase(req, res)
  if (base === undefined) return
  const where = base === null ? '' : 'WHERE audit_events.base_id = ?'
  const params = base === null ? [] : [base]
  const events = db.prepare(`
    SELECT audit_events.action, audit_events.target, audit_events.details, audit_events.created_at AS date,
      users.username
    FROM audit_events LEFT JOIN users ON users.id = audit_events.user_id
    ${where}
    ORDER BY audit_events.id DESC LIMIT 100
  `).all(...params)
  res.json({ events })
})

app.post('/api/transactions', authenticate, (req, res) => {
  const { action, asset: assetName, category, base: baseName, quantity } = req.body
  const allowedActions = req.user.role === 'Logistics Officer' ? logisticsActions : fullActions
  if (!allowedActions.includes(action)) return sendError(res, 403, 'Your role cannot create this record type.')
  if (typeof assetName !== 'string' || !assetName.trim()) return sendError(res, 400, 'Equipment name is required.')
  if (!categories.includes(category)) return sendError(res, 400, 'Choose a valid equipment category.')
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return sendError(res, 400, 'Quantity must be a positive whole number.')

  const base = db.prepare('SELECT id, name FROM bases WHERE name = ?').get(baseName)
  if (!base) return sendError(res, 400, 'Choose a valid base.')
  if (req.user.role === 'Base Commander' && base.id !== req.user.base_id) {
    return sendError(res, 403, 'You can only record operations for your assigned base.')
  }

  const removesStock = ['Transfer out', 'Assignment', 'Expenditure'].includes(action)
  const asset = db.prepare('SELECT * FROM assets WHERE name = ? AND base_id = ?').get(assetName.trim(), base.id)
  if (removesStock && (!asset || asset.quantity < quantity)) {
    return sendError(res, 409, asset ? 'Quantity exceeds available stock.' : 'Equipment is not available at this base.')
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    let assetId
    if (asset) {
      db.prepare('UPDATE assets SET quantity = quantity + ? WHERE id = ?')
        .run(removesStock ? -quantity : quantity, asset.id)
      assetId = asset.id
    } else {
      if (removesStock) {
        db.exec('ROLLBACK')
        return sendError(res, 409, 'Equipment is not available at this base.')
      }
      const code = `EQ-${randomBytes(3).toString('hex').toUpperCase()}`
      assetId = Number(db.prepare(`
        INSERT INTO assets (code, name, category, base_id, quantity, status)
        VALUES (?, ?, ?, ?, ?, 'Available')
      `).run(code, assetName.trim(), category, base.id, quantity).lastInsertRowid)
    }
    const transactionCode = `TX-${Date.now().toString().slice(-8)}`
    db.prepare(`
      INSERT INTO transactions (code, action, asset_id, base_id, quantity, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(transactionCode, action, assetId, base.id, quantity, req.user.id, new Date().toISOString())
    db.prepare(`
      INSERT INTO audit_events (user_id, base_id, action, target, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(req.user.id, base.id, action, `${assetName.trim()} at ${base.name}`, `${quantity} item(s) recorded.`, new Date().toISOString())
    db.exec('COMMIT')
    res.status(201).json({ id: transactionCode, action, asset: assetName.trim(), base: base.name, quantity })
  } catch (error) {
    db.exec('ROLLBACK')
    console.error('Unable to save transaction:', error)
    sendError(res, 500, 'Unable to save this record.')
  }
})

app.use((error, req, res, _next) => {
  if (error instanceof SyntaxError && 'body' in error) return sendError(res, 400, 'Request body must be valid JSON.')
  console.error('API error:', error)
  return sendError(res, 500, 'Unexpected API error.')
})

app.listen(port, '0.0.0.0', () => {
  console.log(`Fieldstock API listening on http://localhost:${port}`)
})
