// nodebb-plugin-camo

const { startProxy, killWorker } = require('./server')
const { info, warn } = require('./logger')
const { ensureBinary } = require('./download')
const { setCamoUrl, parseRaw, parsePost, parseSignature, parseAboutMe } = require('./parser')

const SocketAdmin  = require.main.require('./src/socket.io/admin')
const nbbSettings  = require.main.require('./src/settings')
const pubsub       = require.main.require('./src/pubsub')
const routeHelpers = require.main.require('./src/routes/helpers')
const nconf        = require.main.require('nconf')

const defaultSettings = {
  host: '',
  key: '',
  https: 0,
  useCamoProxy: 0,
  port: 8082,
  bin: '',
}

let settings

exports.init = async ({ router }) => {
  settings = new nbbSettings('camo', '1.0.0', defaultSettings)

  // When the main process dies, kill the worker.
  if (nconf.get('runJobs')) process.once('exit', killWorker)

  routeHelpers.setupAdminPageRoute(router, '/admin/plugins/camo', (req, res) => {
    res.render('admin/plugins/camo', { title: 'Camo' })
  })

  // Called by the admin page after it has saved the settings.
  // Resolves with the key, which is generated here if it was left blank, and
  // with `goCamo` when the internal proxy uses the copy this plugin downloads.
  SocketAdmin.settings.syncCamo = async () => {
    info('C', 'Settings saved.')

    await new Promise(resolve => settings.sync(resolve))

    if (!settings.get('key')) {
      const key = require('crypto').randomBytes(48).toString('base64').replace(/\//g, '=')
      settings.set('key', key)
      await new Promise(resolve => settings.persist(resolve))
    }

    // Download go-camo here, and not only in syncCamo below, so that the
    // admin page hears about it when the download fails.
    let goCamo
    try {
      if (settings.get('useCamoProxy') && !settings.get('bin')) goCamo = await ensureBinary()
    } finally {
      pubsub.publish('syncCamo')
    }

    return { key: settings.get('key'), goCamo }
  }

  pubsub.on('syncCamo', syncCamo)

  syncCamo()
}

exports.addAdminNavigation = async (header) => {
  header.plugins.push({
    route: '/plugins/camo',
    icon: 'fa-image',
    name: 'Camo',
  })

  return header
}

// Update settings when saving from the admin page.
const syncCamo = () => {
  settings.sync(() => {
    // Re-init the Camo url parser.
    const data = {
      host: settings.get('host'),
      key: settings.get('key'),
    }
    if (settings.get('https')) {
      data.regex = /<img[^>]+src=["'](http[^"']+)["'][^>]*>/gi
    } else {
      data.regex = /<img[^>]+src=["'](http[^s][^"']+)["'][^>]*>/gi
    }
    setCamoUrl(data)

    // Re-init the internal go-camo proxy, on the primary node only.
    if (!nconf.get('runJobs')) return

    const sync = ++syncCount

    resolveBin().then((bin) => {
      // A newer save has taken over while go-camo was downloading.
      if (sync !== syncCount) return

      if (bin) {
        startProxy({
          key: settings.get('key'),
          port: settings.get('port'),
          bin,
        })
      } else {
        // Kill any previously started proxy.
        killWorker()
      }
    })
  })
}

let syncCount = 0

// The go-camo executable to run, or null when the internal proxy is off or
// go-camo could not be fetched. A location set by the admin wins, otherwise
// the copy this plugin downloads is used.
const resolveBin = async () => {
  if (!settings.get('useCamoProxy')) return null
  if (settings.get('bin')) return settings.get('bin')

  try {
    return (await ensureBinary()).path
  } catch (err) {
    warn('C', `Not starting go-camo: ${err.message}`)
    return null
  }
}

exports.parseRaw       = parseRaw
exports.parsePost      = parsePost
exports.parseSignature = parseSignature
exports.parseAboutMe   = parseAboutMe
