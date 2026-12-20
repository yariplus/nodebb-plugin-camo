// Settings storage.
//
// Page settings are kept in NodeBB's settings hash `camo`, saved by the
// admin page with the core settings module (a flat hash, checkboxes as
// 'on'/'off'). Anyone with the admin:settings privilege can write that hash.
//
// The go-camo executable and its extra arguments decide what the server
// runs, so they are kept apart, in the `camo:private` object, which only the
// plugin's own socket method writes, and only for full administrators.

const meta = require.main.require('./src/meta')
const db = require.main.require('./src/database')

const HASH = 'camo'
const PRIVATE_KEY = 'camo:private'

const DEFAULT_PORT = 8082
const DEFAULT_MAX_SIZE = 20 // MB

const isOn = value => value === true || value === 1 || ['on', 'true', '1'].includes(String(value))

const toInt = (value, fallback) => {
  const number = parseInt(value, 10)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

const normalize = raw => ({
  host: String(raw.host || '').trim(),
  key: String(raw.key || ''),
  https: isOn(raw.https),
  useCamoProxy: isOn(raw.useCamoProxy),
  port: toInt(raw.port, DEFAULT_PORT) || DEFAULT_PORT,
  maxSize: toInt(raw.maxSize, DEFAULT_MAX_SIZE),
})

// Plugin versions before 2.1 saved everything as JSON in a `_` field, through
// the client settings.sync()/persist() functions that NodeBB 4.17 removed.
// Move those values to plain fields, and the executable to the private store.
//
// Users with the admin:settings privilege can write any field of the settings
// hash, `_` included, but must not choose the executable. So the executable is
// only taken from `_` once, by the first read of the settings after the
// upgrade (at startup), and the private store then records that it is done.
const migrate = async (raw, keepBin) => {
  let old
  try {
    old = JSON.parse(raw._)
  } catch (err) {
    old = {}
  }

  const values = {
    host: old.host || '',
    key: old.key || '',
    https: isOn(old.https) ? 'on' : 'off',
    useCamoProxy: isOn(old.useCamoProxy) ? 'on' : 'off',
    port: String(toInt(old.port, DEFAULT_PORT) || DEFAULT_PORT),
    maxSize: String(DEFAULT_MAX_SIZE),
    sslCert: old.sslCert || '',
    sslKey: old.sslKey || '',
  }

  if (keepBin && old.bin) await db.setObjectField(PRIVATE_KEY, 'bin', String(old.bin))

  // quiet, and replace the whole hash so `_` and `v` go away.
  await meta.settings.set(HASH, values, true, true)

  return values
}

const get = async () => {
  let raw = await meta.settings.get(HASH)
  const migrated = await db.getObjectField(PRIVATE_KEY, 'migrated')
  if (raw && raw._) raw = await migrate(raw, !migrated)
  if (!migrated) await db.setObjectField(PRIVATE_KEY, 'migrated', '1')
  return normalize(raw || {})
}

const setKey = key => meta.settings.set(HASH, { key }, true)

const getPrivate = async () => {
  const data = await db.getObject(PRIVATE_KEY) || {}
  return { bin: String(data.bin || ''), args: String(data.args || '') }
}

const setPrivate = ({ bin, args }) => db.setObject(PRIVATE_KEY, { bin: String(bin || '').trim(), args: String(args || '').trim() })

// Extra go-camo arguments, as typed in the admin page: split on whitespace.
const splitArgs = args => String(args || '').split(/\s+/).filter(Boolean)

module.exports = { get, setKey, getPrivate, setPrivate, splitArgs, normalize, isOn, DEFAULT_PORT, DEFAULT_MAX_SIZE }
