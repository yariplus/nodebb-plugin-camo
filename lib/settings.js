// Settings storage.
//
// Most settings live in NodeBB's `camo` settings hash, saved by the admin
// page through core's settings module (flat values, checkboxes as 'on'/'off').
// Anyone with admin:settings can write to it.
//
// The go-camo executable, its args and the port it listens on control what
// runs on the server, so they go in a separate `camo:private` object that only
// our own socket method writes, and only for full admins. (A port is enough to
// stop NodeBB from starting, if go-camo takes NodeBB's own port first.)

const meta = require.main.require('./src/meta')
const db = require.main.require('./src/database')
const cache = require.main.require('./src/cache')

const HASH = 'camo'
const PRIVATE_KEY = 'camo:private'

const DEFAULT_PORT = 8082
const MIN_PORT = 1024
const MAX_PORT = 65535
const DEFAULT_MAX_SIZE = 20 // MB
const MAX_MAX_SIZE = 1024 * 1024 // MB, so the go-camo flag stays a plain integer

const isOn = value => value === true || value === 1 || ['on', 'true', '1'].includes(String(value))

const toInt = (value, fallback) => {
  const number = String(value ?? '').trim() ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 ? Math.ceil(number) : fallback
}

// A port go-camo may listen on, or null. Not a privileged one.
const parsePort = value => {
  const text = String(value ?? '').trim()
  if (!/^[0-9]{1,5}$/.test(text)) return null
  const port = Number(text)
  return port >= MIN_PORT && port <= MAX_PORT ? port : null
}

// The settings page adds a missing https://, but plugin versions before 1.2
// saved the host as it was typed. In `camo.example.com:8443` the part before the
// colon isn't a scheme.
const withScheme = host => (host && !/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(host) ? `https://${host}` : host)

const normalize = raw => ({
  host: withScheme(String(raw.host || '').trim()),
  key: String(raw.key || '').trim(),
  https: isOn(raw.https),
  useCamoProxy: isOn(raw.useCamoProxy),
  maxSize: Math.min(toInt(raw.maxSize, DEFAULT_MAX_SIZE), MAX_MAX_SIZE),
})

// Plugin versions before 2.1 saved everything as JSON in a `_` field, through
// the client settings.sync()/persist() functions that NodeBB 4.17 removed.
// Move those values to plain fields, and the executable and port to the
// private store.
//
// admin:settings users can write any field, `_` and `port` included, but
// shouldn't get to pick the executable or the port. So we only take those
// from the old settings once, on the first read after upgrading (at
// startup), and mark it done in the private store.
const parseOld = json => {
  try {
    const old = JSON.parse(json)
    return old && typeof old === 'object' ? old : {}
  } catch (err) {
    return {}
  }
}

const migrate = async old => {
  const values = {
    host: old.host || '',
    key: old.key || '',
    https: isOn(old.https) ? 'on' : 'off',
    useCamoProxy: isOn(old.useCamoProxy) ? 'on' : 'off',
    maxSize: String(DEFAULT_MAX_SIZE),
    sslCert: old.sslCert || '',
    sslKey: old.sslKey || '',
  }

  // Every NodeBB process runs this at startup, so the settings have to be
  // readable at each step. Add the plain fields before removing the old ones,
  // rather than have core replace the hash: it deletes it first, and another
  // process could then start without any settings.
  await meta.settings.set(HASH, values, true)
  await db.deleteObjectFields(`settings:${HASH}`, ['_', 'v'])
  cache.del(`settings:${HASH}`)

  return values
}

const get = async () => {
  let raw = await meta.settings.get(HASH) || {}
  const saved = await db.getObject(PRIVATE_KEY) || {}

  // Until now the port was a normal setting.
  let oldPort = raw.port
  let oldBin = ''
  const old = raw._ ? parseOld(raw._) : null
  if (old) {
    oldPort = old.port
    oldBin = old.bin
  }

  const moved = {}
  if (!saved.migrated) {
    moved.migrated = '1'
    if (oldBin) moved.bin = String(oldBin)
  }
  if (saved.port === undefined || saved.port === null) {
    moved.port = String(parsePort(oldPort) || DEFAULT_PORT)
  }
  if (Object.keys(moved).length) await db.setObject(PRIVATE_KEY, moved)

  // Only now that the executable and port are safe, as this removes them.
  if (old) raw = await migrate(old)

  return normalize(raw)
}

const setKey = key => meta.settings.set(HASH, { key }, true)

const getPrivate = async () => {
  const data = await db.getObject(PRIVATE_KEY) || {}
  return { bin: String(data.bin || ''), args: String(data.args || ''), port: parsePort(data.port) || DEFAULT_PORT }
}

const setPrivate = ({ bin, args, port }) => db.setObject(PRIVATE_KEY, {
  bin: String(bin || '').trim(),
  args: String(args || '').trim(),
  port: String(parsePort(port) || DEFAULT_PORT),
})

// Extra go-camo arguments, as typed in the admin page: split on whitespace,
// except inside quotes, like --user-agent="My forum".
const splitArgs = args => (String(args || '').match(/(?:"[^"]*"|'[^']*'|\S)+/g) || [])
  .map(arg => arg.replace(/"([^"]*)"|'([^']*)'/g, (quoted, double, single) => double ?? single))

module.exports = { get, setKey, getPrivate, setPrivate, splitArgs, normalize, isOn, parsePort, DEFAULT_PORT, DEFAULT_MAX_SIZE, MAX_MAX_SIZE }
