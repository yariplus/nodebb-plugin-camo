'use strict'

// The plugin loads NodeBB's own modules through require.main.require. The
// tests run without NodeBB, so those modules are replaced with small
// in-memory stand-ins, which tests can inspect through `fakes`.

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodebb-plugin-camo-'))
const original = require.main.require.bind(require.main)

const config = { base_dir: baseDir, runJobs: true, url: 'https://forum.example.com' }

const objects = new Map()
const db = {
  objects,
  async getObject (key) { return objects.has(key) ? { ...objects.get(key) } : null },
  async setObject (key, values) { objects.set(key, { ...(objects.get(key) || {}), ...values }) },
  async setObjectField (key, field, value) { await db.setObject(key, { [field]: value }) },
  async deleteObjectFields (key, fields) { fields.forEach(field => { if (objects.has(key)) delete objects.get(key)[field] }) },
  async getObjectField (key, field) { return objects.has(key) ? objects.get(key)[field] : null },
}

const settingsSet = []
const meta = {
  settings: {
    async get (hash) { return (await db.getObject(`settings:${hash}`)) || {} },
    async set (hash, values, quiet, clear) {
      settingsSet.push({ hash, values, quiet, clear })
      if (clear) objects.delete(`settings:${hash}`)
      await db.setObject(`settings:${hash}`, values)
    },
  },
}

const pubsub = new EventEmitter()
pubsub.publish = (event, data) => pubsub.emit(event, data)

const admins = new Set()
const cachedPosts = new Map()
const cache = { set (key, value) { cachedPosts.set(key, value) } }
const postCache = { resets: 0, reset () { postCache.resets++ }, getOrCreate: () => cache }

// What was sent to socket rooms, as [room, event, data].
const emitted = []
const sockets = { in: room => ({ emit (...args) { emitted.push([room, ...args]) } }) }

const fakes = {
  db,
  meta,
  settingsSet,
  pubsub,
  admins,
  postCache,
  cachedPosts,
  sockets,
  emitted,
  config,
  routes: [],
  socketAdmin: { settings: {} },
  privileges: { admin: { socketMap: {} } },
  user: { async isAdministrator (uid) { return admins.has(uid) } },
}

// Keeps the tags the tests use, like NodeBB's sanitizer does, and only those.
const posts = { sanitize: html => html.replace(/<(?!\/?(?:img|p)\b[^<>]*>)/g, '&lt;') }

const modules = {
  nconf: { get: key => config[key] },
  winston: { info () {}, warn () {} },
  './src/meta': meta,
  './src/database': db,
  './src/cache': { del () {} },
  './src/pubsub': pubsub,
  './src/posts': posts,
  './src/posts/cache': postCache,
  './src/socket.io': sockets,
  './src/socket.io/admin': fakes.socketAdmin,
  './src/privileges': fakes.privileges,
  './src/user': fakes.user,
  './src/routes/helpers': { setupAdminPageRoute (router, name) { fakes.routes.push(name) } },
}

require.main.require = name => (Object.prototype.hasOwnProperty.call(modules, name) ? modules[name] : original(name))

process.on('exit', () => fs.rmSync(baseDir, { recursive: true, force: true }))

exports.baseDir = baseDir
exports.fakes = fakes
