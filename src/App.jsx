import { useEffect, useMemo, useState } from 'react'
import './App.css'

const formattedDate = new Intl.DateTimeFormat('en', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
}).format(new Date()).toUpperCase()

const navigation = [
  { label: 'Overview', icon: 'grid' },
  { label: 'Inventory', icon: 'box' },
  { label: 'Purchases', icon: 'download' },
  { label: 'Transfers', icon: 'arrows' },
  { label: 'Assignments', icon: 'users' },
  { label: 'Expenditures', icon: 'download' },
  { label: 'Audit log', icon: 'clock' },
]

const baseNames = ['North Base', 'Central Base', 'West Base', 'South Base']
const distributionClasses = ['dist-north', 'dist-central', 'dist-west', 'dist-south']

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  if (response.status === 204) return null
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.error || 'The request could not be completed.')
    error.status = response.status
    throw error
  }
  return data
}

function Icon({ name, size = 18 }) {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    box: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 8 9 5 9-5M3 8v9l9 5 9-5V8M12 13v9" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v4h14v-4" /></>,
    arrows: <><path d="M7 7h14m-4-4 4 4-4 4M17 17H3m4-4-4 4 4 4" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    chevron: <path d="m7 10 5 5 5-5" />,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
  }

  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  )
}

function App() {
  const [page, setPage] = useState('Overview')
  const [user, setUser] = useState(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [loginError, setLoginError] = useState('')
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [baseFilter, setBaseFilter] = useState('All bases')
  const [categoryFilter, setCategoryFilter] = useState('All equipment')
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [assets, setAssets] = useState([])
  const [activity, setActivity] = useState([])
  const [auditEvents, setAuditEvents] = useState([])
  const [dashboard, setDashboard] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [notice, setNotice] = useState('')
  const role = user?.role
  const isBaseCommander = role === 'Base Commander'
  const isLogisticsOfficer = role === 'Logistics Officer'
  const currentBase = isBaseCommander ? user.base : baseFilter
  const availableNavigation = isLogisticsOfficer
    ? navigation.filter((item) => ['Purchases', 'Transfers'].includes(item.label))
    : navigation
  const roleTitle = role === 'Admin' ? 'Administrator' : role
  const canCreateRecord = page !== 'Audit log' && (!isLogisticsOfficer || ['Purchases', 'Transfers'].includes(page))
  const availableActions = isLogisticsOfficer
    ? page === 'Purchases'
      ? ['Purchase']
      : ['Transfer in', 'Transfer out']
    : page === 'Purchases'
      ? ['Purchase']
      : page === 'Transfers'
        ? ['Transfer in', 'Transfer out']
        : page === 'Assignments'
          ? ['Assignment']
          : page === 'Expenditures'
            ? ['Expenditure']
        : ['Purchase', 'Transfer in', 'Transfer out', 'Assignment', 'Expenditure']

  useEffect(() => {
    let active = true
    apiRequest('/api/session')
      .then(({ user: sessionUser }) => {
        if (active) setUser(sessionUser)
      })
      .catch((error) => {
        if (!active) return
        if (error.status !== 401) setNotice(error.message)
      })
      .finally(() => {
        if (active) setCheckingSession(false)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!user) return undefined
    let active = true
    const params = new URLSearchParams()
    if (currentBase && currentBase !== 'All bases') params.set('base', currentBase)
    const queryString = params.toString()
    const query = queryString ? `?${queryString}` : ''
    const requests = []

    if (!isLogisticsOfficer) {
      requests.push(apiRequest(`/api/assets${query}`).then(({ assets: result }) => {
        if (active) setAssets(result)
      }))
    }

    if (page === 'Overview' && !isLogisticsOfficer) {
      requests.push(apiRequest(`/api/dashboard${query}`).then((result) => {
        if (active) setDashboard(result)
      }))
    }

    if (page === 'Audit log') {
      requests.push(apiRequest(`/api/audit${query}`).then(({ events }) => {
        if (active) setAuditEvents(events)
      }))
    } else if (page !== 'Inventory') {
      const scope = {
        Overview: isLogisticsOfficer ? 'purchases' : 'all',
        Purchases: 'purchases',
        Transfers: 'transfers',
        Assignments: 'assignments',
        Expenditures: 'expenditures',
      }[page]
      const activityParams = new URLSearchParams(params)
      if (scope) activityParams.set('scope', scope)
      if (search.trim()) activityParams.set('search', search.trim())
      requests.push(apiRequest(`/api/activity?${activityParams}`).then(({ activity: result }) => {
        if (active) setActivity(result)
      }))
    }

    Promise.all(requests)
      .catch((error) => {
        if (!active) return
        if (error.status === 401) setUser(null)
        setNotice(error.message)
      })
    return () => { active = false }
  }, [user, page, currentBase, search, isLogisticsOfficer, refreshKey])

  const visibleAssets = useMemo(() => assets.filter((asset) => {
    const matchesBase = currentBase === 'All bases' || asset.base === currentBase
    const matchesCategory = categoryFilter === 'All equipment' || asset.category === categoryFilter
    const matchesSearch = `${asset.name} ${asset.code} ${asset.base}`.toLowerCase().includes(search.toLowerCase())
    return matchesBase && matchesCategory && matchesSearch
  }), [assets, currentBase, categoryFilter, search])

  const visibleActivity = useMemo(() => activity.filter((item) => {
    const matchesBase = currentBase === 'All bases' || item.base === currentBase
    const matchesSearch = `${item.id} ${item.action} ${item.asset} ${item.base}`.toLowerCase().includes(search.toLowerCase())
    return matchesBase && matchesSearch
  }), [activity, currentBase, search])
  const visibleAuditEvents = auditEvents.filter((event) => (
    `${event.action} ${event.target} ${event.details} ${event.username || ''}`.toLowerCase().includes(search.toLowerCase())
  ))

  const pageActivity = visibleActivity.filter((item) => {
    if (page === 'Purchases') return item.action === 'Purchase'
    if (page === 'Transfers') return item.action.startsWith('Transfer')
    if (page === 'Assignments') return item.action === 'Assignment'
    if (page === 'Expenditures') return item.action === 'Expenditure'
    return true
  })

  async function createRecord(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const action = String(form.get('action'))
    const assetName = String(form.get('asset')).trim()
    const base = String(form.get('base'))
    const category = String(form.get('category'))
    const quantity = Number(form.get('quantity'))
    try {
      await apiRequest('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({ action, asset: assetName, category, base, quantity }),
      })
      setShowForm(false)
      setNotice(`${action} saved to the activity log.`)
      setRefreshKey((key) => key + 1)
    } catch (error) {
      if (error.status === 401) setUser(null)
      setNotice(error.message)
    }
  }

  async function signIn(event) {
    event.preventDefault()
    setIsSigningIn(true)
    setLoginError('')
    const form = new FormData(event.currentTarget)
    try {
      const { user: sessionUser } = await apiRequest('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          username: form.get('username'),
          password: form.get('password'),
        }),
      })
      setUser(sessionUser)
      setBaseFilter(sessionUser.base || 'All bases')
      setPage(sessionUser.role === 'Logistics Officer' ? 'Purchases' : 'Overview')
      setSearch('')
    } catch (error) {
      setLoginError(error.message)
    } finally {
      setIsSigningIn(false)
    }
  }

  async function signOut() {
    try {
      await apiRequest('/api/logout', { method: 'POST' })
      setUser(null)
      setAssets([])
      setActivity([])
      setDashboard(null)
      setPage('Overview')
      setBaseFilter('All bases')
    } catch (error) {
      if (error.status === 401) setUser(null)
      setNotice(error.message)
    }
  }

  const isOverview = page === 'Overview'
  const isInventory = page === 'Inventory'
  const displayTitle = isOverview ? `Good morning, ${user?.username || ''}` : page
  const displaySubtitle = isOverview
    ? isBaseCommander
      ? `Here’s what’s happening at ${currentBase} today.`
      : 'Here’s what’s happening across your bases today.'
    : `Review and manage ${page.toLowerCase()} across all bases.`

  if (checkingSession) {
    return <main className="login-screen"><div className="login-card"><span className="brand-mark"><span /></span><p className="eyebrow">FIELDSTOCK</p><h1>Checking your session</h1></div></main>
  }

  if (!user) {
    return (
      <main className="login-screen">
        <section className="login-card">
          <span className="brand-mark"><span /></span>
          <p className="eyebrow">FIELDSTOCK · ASSET MANAGEMENT</p>
          <h1>Sign in to your workspace</h1>
          <p className="login-description">Use your account credentials to access your bases and operations.</p>
          <form onSubmit={signIn}>
            <label>Username<input name="username" autoComplete="username" required /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            {(loginError || notice) && <p className="login-error" role="alert">{loginError || notice}</p>}
            <button type="submit" className="primary-button" disabled={isSigningIn}>
              {isSigningIn ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </section>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage(isLogisticsOfficer ? 'Purchases' : 'Overview') }}>
          <span className="brand-mark"><span /></span>
          <span>Fieldstock<small>ASSET MANAGEMENT</small></span>
        </a>

        <div className="workspace-label">WORKSPACE</div>
        <button className="base-switcher" type="button" disabled={isBaseCommander} onClick={() => setBaseFilter(baseFilter === 'All bases' ? 'North Base' : 'All bases')}>
          <span className="base-avatar">{isBaseCommander ? 'NB' : 'HQ'}</span>
          <span className="switcher-copy"><strong>{isBaseCommander ? 'Assigned base' : 'Headquarters'}</strong><small>{currentBase}</small></span>
          <Icon name="chevron" size={16} />
        </button>

        <div className="nav-label">MENU</div>
        <nav className="main-nav" aria-label="Main navigation">
          {availableNavigation.map((item) => (
            <button key={item.label} className={`nav-link ${page === item.label ? 'active' : ''}`} onClick={() => { setPage(item.label); setSearch('') }} type="button">
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.label === 'Audit log' && <span className="nav-count">8</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <span className="help-dot">?</span>
            <strong>Need a hand?</strong>
            <p>Visit the quick start guide to learn the basics.</p>
            <button type="button" onClick={() => setNotice('Quick start guide is coming soon.')}>Open guide <span>↗</span></button>
          </div>
          <div className="profile-button">
            <span className="profile-avatar">{user.username.slice(0, 2).toUpperCase()}</span>
            <span className="profile-copy"><strong>{user.username}</strong><small>{roleTitle}</small></span>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>{page}</strong></div>
          <div className="topbar-actions">
            <span className="sync-status"><span /> Connected</span>
            <button type="button" className="icon-button notification-button" aria-label="Notifications" onClick={() => setNotice('You’re all caught up.')}>
              <Icon name="bell" />
              <span className="notification-dot" />
            </button>
            <button type="button" className="topbar-signout" onClick={signOut}>Sign out</button>
          </div>
        </header>

        <div className="page-content">
          <section className="page-heading">
            <div>
              <p className="eyebrow">{isOverview ? formattedDate : 'ASSET OPERATIONS'}</p>
              <h1>{displayTitle}<span className="heading-period">{isOverview ? '.' : ''}</span></h1>
              <p className="heading-subtitle">{displaySubtitle}</p>
            </div>
            {canCreateRecord && <button type="button" className="primary-button" onClick={() => setShowForm(true)}><Icon name="plus" size={17} /> New record</button>}
          </section>

          <section className="filter-row" aria-label="Dashboard filters">
            <label className="search-field">
              <Icon name="search" size={17} />
              <input aria-label="Search assets or activity" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search anything..." />
              <kbd>⌘ K</kbd>
            </label>
            <label className="filter-select">
              <span>Base</span>
              <select aria-label="Filter by base" value={currentBase} disabled={isBaseCommander} onChange={(event) => setBaseFilter(event.target.value)}>
                {!isBaseCommander && <option>All bases</option>}
              {(isBaseCommander ? [user.base] : baseNames).map((base) => <option key={base}>{base}</option>)}
              </select>
            </label>
            <label className="filter-select equipment-select">
              <span>Equipment</span>
              <select aria-label="Filter by equipment type" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                <option>All equipment</option><option>Vehicles</option><option>Communications</option><option>Power</option><option>Medical</option>
              </select>
            </label>
            <button type="button" className="date-filter" onClick={() => setNotice('Showing activity for the last 30 days.')}>
              <Icon name="clock" size={16} /><span>Last 30 days</span><Icon name="chevron" size={15} />
            </button>
          </section>

          {isOverview ? (
            <>
              <section className="metrics-grid" aria-label="Key metrics">
                <article className="metric-card">
                  <div className="metric-heading"><span>Opening balance</span><span className="metric-icon neutral"><Icon name="box" size={17} /></span></div>
                  <div className="metric-value">{(dashboard?.openingBalance ?? 0).toLocaleString()} <span>items</span></div>
                  <div className="metric-foot"><span className="muted-dot" /> Calculated from recorded movements</div>
                </article>
                <article className="metric-card">
                  <div className="metric-heading"><span>Closing balance</span><span className="metric-icon green"><Icon name="box" size={17} /></span></div>
                  <div className="metric-value">{(dashboard?.closingBalance ?? 0).toLocaleString()} <span>items</span></div>
                  <div className="metric-foot">{currentBase === 'All bases' ? 'Across all bases' : currentBase}</div>
                </article>
                <article className="metric-card">
                  <div className="metric-heading"><span>Net movement</span><span className="metric-icon blue"><Icon name="arrows" size={17} /></span></div>
                  <div className="metric-value">{dashboard?.netMovement > 0 ? '+' : ''}{dashboard?.netMovement ?? 0} <span>items</span></div>
                  <div className="metric-foot"><span className="positive">{(dashboard?.inbound ?? 0).toLocaleString()} in</span><span className="foot-separator">·</span><span className="negative">{(dashboard?.outbound ?? 0).toLocaleString()} out</span></div>
                </article>
                <article className="metric-card">
                  <div className="metric-heading"><span>Assigned</span><span className="metric-icon amber"><Icon name="users" size={17} /></span></div>
                  <div className="metric-value">{dashboard?.assignedPercent ?? 0}<span className="percent">%</span></div>
                  <div className="metric-foot">{(dashboard?.assigned ?? 0).toLocaleString()} items assigned</div>
                  <div className="metric-progress"><span style={{ width: `${dashboard?.assignedPercent ?? 0}%` }} /></div>
                </article>
                <article className="metric-card">
                  <div className="metric-heading"><span>Expended</span><span className="metric-icon amber"><Icon name="download" size={17} /></span></div>
                  <div className="metric-value">{(dashboard?.expended ?? 0).toLocaleString()} <span>items</span></div>
                  <div className="metric-foot">Total recorded expenditures</div>
                </article>
              </section>

              <section className={`content-grid ${isBaseCommander ? 'commander-view' : ''}`}>
                {isBaseCommander ? (
                  <article className="panel commander-summary">
                    <div className="panel-header"><div><h2>Your assigned base</h2><p>Only {currentBase} records are shown for your role.</p></div><span className="base-avatar">{currentBase.slice(0, 1)}B</span></div>
                    <div className="base-total"><strong>{visibleAssets.reduce((total, asset) => total + asset.quantity, 0)}</strong><span>tracked items</span></div>
                    <div className="base-breakdown">
                      {['Vehicles', 'Communications', 'Power', 'Medical'].map((category) => {
                        const count = visibleAssets.filter((asset) => asset.category === category).reduce((total, asset) => total + asset.quantity, 0)
                        return <div key={category}><span>{category}</span><strong>{count}</strong></div>
                      })}
                    </div>
                  </article>
                ) : (
                  <>
                <article className="panel movement-panel">
                  <div className="panel-header">
                    <div><h2>Asset movement</h2><p>Recorded inbound and outbound totals</p></div>
                    <button className="text-button" type="button" onClick={() => setPage('Transfers')}>View report <span>↗</span></button>
                  </div>
                  <div className="chart-legend"><span><i className="legend-in" /> Inbound</span><span><i className="legend-out" /> Outbound</span></div>
                  <div className="movement-summary">
                    <div><span>Inbound</span><strong>{(dashboard?.inbound ?? 0).toLocaleString()}</strong><small>purchases and transfers in</small></div>
                    <div><span>Outbound</span><strong>{(dashboard?.outbound ?? 0).toLocaleString()}</strong><small>transfers, assignments and expenditures</small></div>
                  </div>
                </article>

                <article className="panel base-panel">
                  <div className="panel-header">
                    <div><h2>Assets by base</h2><p>Distribution across locations</p></div>
                    <button className="more-button" type="button" aria-label="More base options" onClick={() => setNotice('Base distribution options opened.')}>•••</button>
                  </div>
                  <div className="base-total"><strong>{(dashboard?.closingBalance ?? 0).toLocaleString()}</strong><span>total items</span></div>
                  <div className="distribution-bar">{(dashboard?.bases ?? []).map((base, index) => (
                  <span key={base.name} className={distributionClasses[index % distributionClasses.length]} style={{ width: `${dashboard.closingBalance ? (base.quantity / dashboard.closingBalance) * 100 : 0}%` }} />
                  ))}</div>
                  <div className="base-list">
                  {(dashboard?.bases ?? []).map((base, index) => (
                    <div key={base.name}><span className="base-name"><i className={`base-color ${distributionClasses[index % distributionClasses.length]}`} />{base.name}</span><strong>{base.quantity.toLocaleString()} <small>{dashboard.closingBalance ? Math.round((base.quantity / dashboard.closingBalance) * 100) : 0}%</small></strong></div>
                  ))}
                  </div>
                </article>
                  </>
                )}
              </section>
            </>
          ) : (
            <section className="panel list-panel">
              <div className="panel-header list-heading">
                <div><h2>{isInventory ? 'Equipment register' : `Recent ${page.toLowerCase()}`}</h2><p>{isInventory ? `${visibleAssets.length} equipment records` : `${pageActivity.length} activity records`}</p></div>
                <button className="secondary-button" type="button" onClick={() => setNotice('Your filtered list is ready to export.')}>Export list <span>↓</span></button>
              </div>
              {isInventory ? (
                <div className="table-scroll"><table><thead><tr><th>EQUIPMENT</th><th>BASE</th><th>QUANTITY</th><th>STATUS</th><th /></tr></thead><tbody>
                  {visibleAssets.map((asset) => <tr key={asset.code}><td><div className="asset-cell"><span className="asset-symbol"><Icon name="box" size={16} /></span><span><strong>{asset.name}</strong><small>{asset.code} · {asset.category}</small></span></div></td><td>{asset.base}</td><td><strong>{asset.quantity}</strong></td><td><span className={`status-pill ${asset.status.toLowerCase()}`}>{asset.status}</span></td><td><button className="row-menu" aria-label={`Options for ${asset.name}`} onClick={() => setNotice(`${asset.name} options opened.`)}>•••</button></td></tr>)}
                </tbody></table></div>
              ) : page === 'Audit log' ? (
                <AuditTable events={visibleAuditEvents} />
              ) : (
                <ActivityTable activity={pageActivity} />
              )}
            </section>
          )}

          {isOverview && (
            <section className="panel activity-panel">
              <div className="panel-header list-heading">
                <div><h2>Recent activity</h2><p>Latest changes across your workspace</p></div>
                <button className="text-button" type="button" onClick={() => setPage('Audit log')}>View all activity <span>→</span></button>
              </div>
              <ActivityTable activity={visibleActivity.slice(0, 4)} />
            </section>
          )}

          <footer className="page-footer"><span>Fieldstock <span className="footer-dot">·</span> Asset operations, made clear.</span><span>Data updated just now</span></footer>
        </div>
      </main>

      {notice && <div className="toast" role="status">{notice}<button type="button" aria-label="Dismiss notification" onClick={() => setNotice('')}><Icon name="close" size={15} /></button></div>}

      {showForm && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowForm(false) }}>
          <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-heading"><div><p className="eyebrow">ASSET OPERATIONS</p><h2 id="modal-title">Create a record</h2></div><button className="icon-button" type="button" aria-label="Close" onClick={() => setShowForm(false)}><Icon name="close" /></button></div>
            <p className="modal-description">Record a purchase, transfer, assignment, or expenditure. Every change is added to the activity log.</p>
            <form onSubmit={createRecord}>
              <label>Record type<select name="action" required>{availableActions.map((action) => <option key={action}>{action}</option>)}</select></label>
              <label>Equipment name<input name="asset" list="asset-options" placeholder="e.g. Field radio" required /><datalist id="asset-options">{assets.map((asset) => <option key={asset.code} value={asset.name} />)}</datalist></label>
              <div className="form-row">
                <label>Equipment type<select name="category" required><option>Vehicles</option><option>Communications</option><option>Power</option><option>Medical</option></select></label>
                <label>Quantity<input name="quantity" type="number" min="1" step="1" placeholder="0" required /></label>
              </div>
              <label>Base<select name="base" defaultValue={currentBase === 'All bases' ? baseNames[0] : currentBase} required>{(isBaseCommander ? [user.base] : baseNames).map((base) => <option key={base}>{base}</option>)}</select></label>
              <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button type="submit" className="primary-button">Save record</button></div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

function ActivityTable({ activity }) {
  if (!activity.length) return <div className="empty-state">No matching records. Try changing your filters.</div>
  return (
    <div className="table-scroll"><table><thead><tr><th>ACTIVITY</th><th>EQUIPMENT</th><th>BASE</th><th>QUANTITY</th><th>DATE</th><th>STATUS</th></tr></thead><tbody>
      {activity.map((item) => <tr key={item.id}><td><div className="activity-cell"><span className={`activity-icon ${item.action.toLowerCase().replace(' ', '-')}`}><Icon name={item.action.includes('Transfer') ? 'arrows' : item.action === 'Assignment' ? 'users' : 'download'} size={15} /></span><span><strong>{item.action}</strong><small>{item.id}</small></span></div></td><td>{item.asset}</td><td>{item.base}</td><td className={item.quantity.startsWith('+') ? 'quantity-positive' : 'quantity-negative'}>{item.quantity}</td><td className="date-cell">{item.date}</td><td><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></td></tr>)}
    </tbody></table></div>
  )
}

function AuditTable({ events }) {
  if (!events.length) return <div className="empty-state">No audit events have been recorded yet.</div>
  return (
    <div className="table-scroll"><table><thead><tr><th>ACTION</th><th>TARGET</th><th>DETAILS</th><th>USER</th><th>DATE</th></tr></thead><tbody>
      {events.map((event, index) => (
        <tr key={`${event.date}-${event.action}-${index}`}><td>{event.action}</td><td>{event.target}</td><td>{event.details}</td><td>{event.username || 'System'}</td><td className="date-cell">{event.date}</td></tr>
      ))}
    </tbody></table></div>
  )
}

export default App
