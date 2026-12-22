// nodebb-plugin-camo

const crypto = require('crypto')

const { startProxy, killWorker } = require('./server')
const { info, warn } = require('./logger')
const { ensureBinary } = require('./download')
const parser = require('./parser')
const { coverLinkPreviews } = require('./link-previews')
const store = require('./settings')

const SocketAdmin  = require.main.require('./src/socket.io/admin')
const privileges   = require.main.require('./src/privileges')
const user         = require.main.require('./src/user')
const postCache    = require.main.require('./src/posts/cache')
const pubsub       = require.main.require('./src/pubsub')
const routeHelpers = require.main.require('./src/routes/helpers')
const nconf        = require.main.require('nconf')

const generateKey = () => crypto.randomBytes(48).toString('base64').replace(/\//g, '=')

exports.init = async ({ router }) => {
  // When the main process dies, kill the worker.
  if (nconf.get('runJobs')) process.once('exit', killWorker)

  routeHelpers.setupAdminPageRoute(router, '/admin/plugins/camo', (req, res) => {
    res.render('admin/plugins/camo', { title: 'Camo' })
  })

  // NodeBB gives every plugins/ page to admin:settings, so the socket
  // methods get the same privilege. Changing the go-camo executable, its
  // args and its port is still limited to full admins.
  privileges.admin.socketMap['admin.settings.getCamo'] = 'admin:settings'
  privileges.admin.socketMap['admin.settings.syncCamo'] = 'admin:settings'

  coverLinkPreviews()

  SocketAdmin.settings.getCamo = getCamo
  SocketAdmin.settings.syncCamo = saveCamo

  pubsub.on('syncCamo', () => {
    syncCamo().catch(err => warn('C', `Could not apply the settings: ${err.message}`))
  })

  await syncCamo()
}

exports.addAdminNavigation = async (header) => {
  header.plugins.push({
    route: '/plugins/camo',
    icon: 'fa-image',
    name: 'Camo',
  })

  return header
}

// The settings that only full administrators can change.
const getCamo = async (socket) => ({
  ...await store.getPrivate(),
  canEditExecutable: await user.isAdministrator(socket.uid),
})

// The ports NodeBB itself listens on. go-camo must not take one: it starts
// before NodeBB opens its port, and NodeBB would then fail to start.
const nodebbPorts = () => [].concat(nconf.get('port') || 4567).map(port => parseInt(port, 10)).filter(Number.isFinite)

const checkPort = (port) => {
  if (!port || nodebbPorts().includes(port)) throw new Error('[[camo:error-port]]')
  return port
}

// The admin page calls this after saving the normal settings, passing the
// go-camo executable, args and port (those are stored separately). Returns
// the key, generating one if it was blank, plus `goCamo` if we downloaded
// go-camo.
const saveCamo = async (socket, data) => {
  try {
    return await savePrivate(socket, data)
  } finally {
    // The normal settings are saved by now, so apply them even if the
    // executable, args or port were refused.
    pubsub.publish('syncCamo')
  }
}

const savePrivate = async (socket, data) => {
  data = data && typeof data === 'object' ? data : {}

  const current = await store.getPrivate()
  const wanted = {
    bin: typeof data.bin === 'string' ? data.bin.trim() : current.bin,
    args: typeof data.args === 'string' ? data.args.trim() : current.args,
    port: current.port,
  }
  const portGiven = typeof data.port === 'string' || typeof data.port === 'number'
  if (portGiven) wanted.port = String(data.port).trim() ? store.parsePort(data.port) : store.DEFAULT_PORT

  const changed = wanted.bin !== current.bin || wanted.args !== current.args || wanted.port !== current.port
  if (changed && !await user.isAdministrator(socket.uid)) throw new Error('[[camo:error-executable-admin-only]]')
  // Also when unchanged, so a bad port saved earlier gets reported.
  if (portGiven) checkPort(wanted.port)
  if (changed) await store.setPrivate(wanted)

  const settings = await store.get()

  if (!settings.key) {
    settings.key = generateKey()
    await store.setKey(settings.key)
  }

  if (settings.host && !parser.cleanHost(settings.host)) throw new Error('[[camo:error-host]]')

  info('C', 'Settings saved.')

  // Download here as well as in syncCamo, so a failed download shows up as
  // an error on the admin page.
  let goCamo
  if (settings.useCamoProxy && !wanted.bin) goCamo = await ensureBinary()

  return { key: settings.key, goCamo }
}

const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch (err) {
    return ''
  }
}

// Last applied host/key/https, so we know when cached posts are stale.
let applied = null
let syncCount = 0

// Apply the saved settings to this process: set up the url signer, and on
// the primary node, (re)start the internal go-camo proxy.
const syncCamo = async () => {
  const settings = await store.get()

  const rewriting = parser.setCamoUrl({
    host: settings.host,
    key: settings.key,
    https: settings.https,
    // The forum's own images do not need the proxy.
    skipHosts: [hostOf(nconf.get('url'))].filter(Boolean),
    baseUrl: nconf.get('url'),
  })
  if (!rewriting && settings.host && settings.key) {
    warn('C', `Not rewriting images, "${settings.host}" isn't an http(s) address.`)
  }

  // Cached posts still have urls signed with the old host/key, and go-camo
  // rejects those, so clear the cache when either changes.
  const signature = JSON.stringify([settings.host, settings.key, settings.https])
  if (applied !== null && applied !== signature) {
    postCache.reset()
    info('C', 'Settings changed, clearing the post cache.')
  }
  applied = signature

  // Re-init the internal go-camo proxy, on the primary node only.
  if (!nconf.get('runJobs')) return

  const sync = ++syncCount
  const { bin: customBin, args, port } = await store.getPrivate()
  const bin = await resolveBin(settings, customBin)

  // Someone saved again while we were downloading, let that run win.
  if (sync !== syncCount) return

  if (bin && nodebbPorts().includes(port)) {
    warn('C', `Not starting go-camo: port ${port} is NodeBB's own port. Pick another one in the plugin settings.`)
    killWorker()
  } else if (bin) {
    startProxy({
      key: settings.key,
      port,
      bin,
      args: [
        ...(settings.maxSize > 0 ? [`--max-size=${settings.maxSize * 1024}`] : []),
        ...store.splitArgs(args),
      ],
    })
  } else {
    // Kill any previously started proxy.
    killWorker()
  }
}

// Which go-camo to run: the admin's custom path if set, otherwise our
// downloaded copy. null if the internal proxy is off or the download failed.
const resolveBin = async (settings, customBin) => {
  if (!settings.useCamoProxy) return null
  if (customBin) return customBin

  try {
    return (await ensureBinary()).path
  } catch (err) {
    warn('C', `Not starting go-camo: ${err.message}`)
    return null
  }
}

exports.parseRaw       = parser.parseRaw
exports.parsePost      = parser.parsePost
exports.parseSignature = parser.parseSignature
exports.parseAboutMe   = parser.parseAboutMe
exports.parseMessages  = parser.parseMessages
