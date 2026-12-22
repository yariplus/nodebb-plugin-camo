// nodebb-plugin-camo

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const { startProxy, killWorker, isStarted } = require('./server')
const { info, warn } = require('./logger')
const { ensureBinary } = require('./download')
const parser = require('./parser')
const { coverLinkPreviews, forgetPosts, notePost } = require('./link-previews')
const { coverEmail, coverNewPost, coverNotifications } = require('./replies')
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

  pubsub.on('syncCamo', async (data) => {
    let failed = false
    try {
      const expected = await syncCamo()
      const sync = syncCount
      // After another save, whether this go-camo started no longer matters.
      failed = expected && !await isStarted() && sync === syncCount
    } catch (err) {
      failed = true
      warn('C', `Could not apply the settings: ${err.message}`)
    }
    if (nconf.get('runJobs') && data && data.id) pubsub.publish('syncCamoDone', { id: data.id, failed })
  })

  pubsub.on('syncCamoDone', ({ id, failed }) => {
    if (waiting.has(id)) waiting.get(id)(!failed)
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
// before NodeBB opens its port, and NodeBB would then fail to start. With several
// ports, each process only knows its own, so get the others from the config file.
const nodebbPorts = () => {
  let configured = []
  try {
    const file = path.resolve(nconf.get('base_dir'), nconf.get('config') || nconf.get('CONFIG') || 'config.json')
    configured = JSON.parse(fs.readFileSync(file, 'utf8')).port || []
  } catch (err) {
    // No config file: NodeBB is set up through the environment.
  }
  return [].concat(configured, nconf.get('port') || 4567).map(port => parseInt(port, 10)).filter(Number.isFinite)
}

const checkPort = (port) => {
  if (!port || nodebbPorts().includes(port)) throw new Error('[[camo:error-port]]')
  return port
}

// Saves that wait for the process that runs go-camo to say if it started.
const waiting = new Map()
const START_TIMEOUT = 150000 // It may have to download go-camo first.

// Apply the saved settings in every NodeBB process, and wait for go-camo.
const applyAndWait = () => new Promise((resolve) => {
  const id = crypto.randomUUID()
  const done = (started) => {
    clearTimeout(timer)
    waiting.delete(id)
    resolve(started)
  }
  const timer = setTimeout(() => {
    warn('C', 'The NodeBB process that runs go-camo didn\'t answer.')
    done(false)
  }, START_TIMEOUT)
  waiting.set(id, done)
  pubsub.publish('syncCamo', { id })
})

const withoutScheme = url => url.replace(/^https?:/, '')

// The admin page calls this after saving the normal settings, passing the
// go-camo executable, args and port (those are stored separately). Returns
// the key, generating one if it was blank, plus `goCamo` if we downloaded
// go-camo, and `error` if everything was saved but won't work.
const saveCamo = async (socket, data) => {
  let settings, bin
  try {
    ({ settings, bin } = await savePrivate(socket, data))
  } catch (err) {
    // The normal settings are saved by now, so apply them even if the
    // executable, args or port were refused.
    pubsub.publish('syncCamo')
    throw err
  }

  const result = { key: settings.key }

  if (settings.useCamoProxy) {
    // Download here as well as in syncCamo, so a failed download shows up as
    // an error on the admin page.
    try {
      if (!bin) result.goCamo = await ensureBinary()
    } catch (err) {
      result.error = err.message
    }
  }

  if (settings.useCamoProxy && !result.error) {
    if (!await applyAndWait()) result.error = '[[camo:error-start]]'
  } else {
    pubsub.publish('syncCamo')
  }

  if (settings.host && !result.error) {
    const host = parser.cleanHost(settings.host)
    if (!host) result.error = '[[camo:error-host]]'
    else if (withoutScheme(host) === withoutScheme(parser.cleanHost(nconf.get('url')))) result.error = '[[camo:error-host-forum]]'
  }

  return result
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

  info('C', 'Settings saved.')

  return { settings, bin: wanted.bin }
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
// the primary node, (re)start the internal go-camo proxy. Returns true if go-camo
// should now be running here.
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
    forgetPosts()
    info('C', 'Settings changed, clearing the post cache.')
  }
  applied = signature

  // Re-init the internal go-camo proxy, on the primary node only.
  if (!nconf.get('runJobs')) return false

  const sync = ++syncCount
  const { bin: customBin, args, port } = await store.getPrivate()
  const bin = await resolveBin(settings, customBin)

  // Someone saved again while we were downloading, let that run win.
  if (sync !== syncCount) return false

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

  return settings.useCamoProxy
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
exports.notePost       = notePost
exports.parseSignature = parser.parseSignature
exports.parseAboutMe   = parser.parseAboutMe
exports.parseMessages  = parser.parseMessages

exports.coverEmail         = coverEmail
exports.coverNewPost       = coverNewPost
exports.coverNotifications = coverNotifications
