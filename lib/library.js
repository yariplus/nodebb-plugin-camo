// nodebb-plugin-camo

const crypto = require('crypto')

const { startProxy, killWorker } = require('./server')
const { info, warn } = require('./logger')
const { ensureBinary } = require('./download')
const parser = require('./parser')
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

  // The page is open to the admin:settings privilege (NodeBB maps every
  // plugins/ page to it), so its socket methods are too. Only the go-camo
  // executable and its arguments are kept to full administrators.
  privileges.admin.socketMap['admin.settings.getCamo'] = 'admin:settings'
  privileges.admin.socketMap['admin.settings.syncCamo'] = 'admin:settings'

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

// Called by the admin page after it has saved the settings, with the go-camo
// executable and arguments, which are stored apart from the other settings.
// Resolves with the key, which is generated here if it was left blank, and
// with `goCamo` when the internal proxy uses the copy this plugin downloads.
const saveCamo = async (socket, data) => {
  data = data || {}

  const current = await store.getPrivate()
  const wanted = {
    bin: typeof data.bin === 'string' ? data.bin.trim() : current.bin,
    args: typeof data.args === 'string' ? data.args.trim() : current.args,
  }

  if (wanted.bin !== current.bin || wanted.args !== current.args) {
    if (!await user.isAdministrator(socket.uid)) throw new Error('[[camo:error-executable-admin-only]]')
    await store.setPrivate(wanted)
  }

  const settings = await store.get()

  if (!settings.key) {
    settings.key = generateKey()
    await store.setKey(settings.key)
  }

  info('C', 'Settings saved.')

  // Download go-camo here, and not only in syncCamo below, so that the
  // admin page hears about it when the download fails.
  let goCamo
  try {
    if (settings.useCamoProxy && !wanted.bin) goCamo = await ensureBinary()
  } finally {
    pubsub.publish('syncCamo')
  }

  return { key: settings.key, goCamo }
}

const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch (err) {
    return ''
  }
}

// What the url rewriting depends on, to tell when cached posts are stale.
let applied = null
let syncCount = 0

// Applies the saved settings in this process: the url signer, and on the
// primary node the internal go-camo proxy.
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
    warn('C', `Not rewriting images: the go-camo host "${settings.host}" is not an http(s) address.`)
  }

  // NodeBB caches parsed posts, which still hold urls made with the old
  // host or key (images signed with an old key are refused by go-camo).
  const signature = JSON.stringify([settings.host, settings.key, settings.https])
  if (applied !== null && applied !== signature) {
    postCache.reset()
    info('C', 'Cleared the post cache, so posts are rewritten with the new settings.')
  }
  applied = signature

  // Re-init the internal go-camo proxy, on the primary node only.
  if (!nconf.get('runJobs')) return

  const sync = ++syncCount
  const { bin: customBin, args } = await store.getPrivate()
  const bin = await resolveBin(settings, customBin)

  // A newer save has taken over while go-camo was downloading.
  if (sync !== syncCount) return

  if (bin) {
    startProxy({
      key: settings.key,
      port: settings.port,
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

// The go-camo executable to run, or null when the internal proxy is off or
// go-camo could not be fetched. A location set by an administrator wins,
// otherwise the copy this plugin downloads is used.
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
