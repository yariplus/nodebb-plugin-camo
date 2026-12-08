// nodebb-plugin-camo

const { startProxy, killWorker } = require('./server')
const { info } = require('./logger')
const { setCamoUrl, parseRaw, parsePost, parseSignature, parseAboutMe } = require('./parser')

const SocketAdmin  = require.main.require('./src/socket.io/admin')
const nbbSettings  = require.main.require('./src/settings')
const pubsub       = require.main.require('./src/pubsub')
const routeHelpers = require.main.require('./src/routes/helpers')
const nconf        = require.main.require('nconf')

const defaultSettings = {
  host: '',
  key: '',
  type: 'path',
  https: 0,
  useCamoProxy: 0,
  port: 8082,
  bin: 'go-camo',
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
  // Resolves with the key, which is generated here if it was left blank.
  SocketAdmin.settings.syncCamo = async () => {
    info('C', 'Settings saved.')

    await new Promise(resolve => settings.sync(resolve))

    if (!settings.get('key')) {
      const key = require('crypto').randomBytes(48).toString('base64').replace(/\//g, '=')
      settings.set('key', key)
      await new Promise(resolve => settings.persist(resolve))
    }

    pubsub.publish('syncCamo')

    return { key: settings.get('key') }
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
    const useProxy = !!settings.get('useCamoProxy')

    const data = {
      host: settings.get('host'),
      key: settings.get('key'),
      // go-camo only understands path urls, it has no query string format.
      type: useProxy ? 'path' : settings.get('type'),
    }
    if (settings.get('https')) {
      data.regex = /<img[^>]+src=["'](http[^"']+)["'][^>]*>/gi
    } else {
      data.regex = /<img[^>]+src=["'](http[^s][^"']+)["'][^>]*>/gi
    }
    setCamoUrl(data)

    // Re-init the internal go-camo proxy.
    if (useProxy) {
      startProxy({
        key: settings.get('key'),
        port: settings.get('port'),
        bin: settings.get('bin'),
      })
    } else {
      // Kill any previously started proxy.
      killWorker()
    }
  })
}

exports.parseRaw       = parseRaw
exports.parsePost      = parsePost
exports.parseSignature = parseSignature
exports.parseAboutMe   = parseAboutMe
