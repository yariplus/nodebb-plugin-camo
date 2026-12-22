'use strict'

const assert = require('node:assert')
const childProcess = require('child_process')
const { EventEmitter } = require('events')
const { test, before, beforeEach } = require('node:test')

const { fakes } = require('./helpers')

// No real go-camo is started.
const spawned = []
childProcess.spawn = (bin, args, options) => {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.kill = () => { child.killed = true }
  spawned.push({ bin, args, options })
  return child
}

const library = require('../lib/library')
const parser = require('../lib/parser')

const ADMIN = 1
const DELEGATE = 2
const admin = { uid: ADMIN }
const delegate = { uid: DELEGATE }

// pubsub runs syncCamo without waiting; let it finish.
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

const saveSettings = values => fakes.db.setObject('settings:camo', values)

before(async () => {
  fakes.admins.add(ADMIN)
  await library.init({ router: {} })
})

beforeEach(() => {
  fakes.db.objects.clear()
  spawned.length = 0
})

test('registers the admin page and its socket methods for admin:settings', () => {
  assert.deepStrictEqual(fakes.routes, ['/admin/plugins/camo'])
  assert.strictEqual(fakes.privileges.admin.socketMap['admin.settings.getCamo'], 'admin:settings')
  assert.strictEqual(fakes.privileges.admin.socketMap['admin.settings.syncCamo'], 'admin:settings')
  assert.strictEqual(typeof fakes.socketAdmin.settings.syncCamo, 'function')
})

test('generates a key when none is set', async () => {
  await saveSettings({ host: 'https://camo.example.org/', key: '', useCamoProxy: 'off' })

  const { key } = await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  assert.ok(key.length >= 64)
  assert.strictEqual((await fakes.db.getObject('settings:camo')).key, key)
})

test('administrators can set the executable and its arguments', async () => {
  await saveSettings({ key: 'k', useCamoProxy: 'off' })

  await fakes.socketAdmin.settings.syncCamo(admin, { bin: '/opt/go-camo ', args: '--verbose' })
  await settle()

  const { bin, args } = await fakes.db.getObject('camo:private')
  assert.deepStrictEqual({ bin, args }, { bin: '/opt/go-camo', args: '--verbose' })
  assert.deepStrictEqual(await fakes.socketAdmin.settings.getCamo(admin), { bin: '/opt/go-camo', args: '--verbose', port: 8082, canEditExecutable: true })
})

test('delegated users can save, but not change the executable or port', async () => {
  await saveSettings({ key: 'k', useCamoProxy: 'off' })
  await fakes.db.setObject('camo:private', { bin: '/opt/go-camo', args: '', port: '8082', migrated: '1' })

  await assert.rejects(fakes.socketAdmin.settings.syncCamo(delegate, { bin: '/bin/sh', args: '' }), /error-executable-admin-only/)
  await assert.rejects(fakes.socketAdmin.settings.syncCamo(delegate, { bin: '/opt/go-camo', args: '--prof' }), /error-executable-admin-only/)
  await assert.rejects(fakes.socketAdmin.settings.syncCamo(delegate, { port: '9000' }), /error-executable-admin-only/)
  assert.deepStrictEqual(await fakes.db.getObject('camo:private'), { bin: '/opt/go-camo', args: '', port: '8082', migrated: '1' })

  // Unchanged values, or none at all, are fine.
  await fakes.socketAdmin.settings.syncCamo(delegate, { bin: '/opt/go-camo', args: '', port: '8082' })
  await fakes.socketAdmin.settings.syncCamo(delegate, {})
  await settle()

  assert.strictEqual((await fakes.socketAdmin.settings.getCamo(delegate)).canEditExecutable, false)
})

test('starts go-camo with the size limit and extra arguments', async () => {
  await saveSettings({ key: 'k', useCamoProxy: 'on', maxSize: '5' })
  await fakes.db.setObject('camo:private', { bin: '/opt/go-camo', args: '--timeout=10s', port: '9002' })

  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  assert.strictEqual(spawned.length, 1)
  assert.strictEqual(spawned[0].bin, '/opt/go-camo')
  assert.deepStrictEqual(spawned[0].args, ['--max-size=5120', '--timeout=10s'])
  assert.strictEqual(spawned[0].options.env.GOCAMO_LISTEN, '127.0.0.1:9002')
})

test('a size limit of 0 passes no --max-size', async () => {
  await saveSettings({ key: 'k', useCamoProxy: 'on', maxSize: '0' })
  await fakes.db.setObject('camo:private', { bin: '/opt/go-camo', args: '' })

  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  assert.deepStrictEqual(spawned[0].args, [])
})

test('clears the post cache when the host, key or https setting changes', async () => {
  await saveSettings({ host: 'https://camo.example.org/', key: 'a', https: 'off', useCamoProxy: 'off' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()
  const resets = fakes.postCache.resets

  // Saving the same settings again keeps the cache.
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()
  assert.strictEqual(fakes.postCache.resets, resets)

  await saveSettings({ key: 'b' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()
  assert.strictEqual(fakes.postCache.resets, resets + 1)

  await saveSettings({ https: 'on' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()
  assert.strictEqual(fakes.postCache.resets, resets + 2)
})

test('covers posts that link-preview puts in the cache and the open topic itself', async () => {
  await saveSettings({ host: 'https://camo.example.org/', key: 'k', useCamoProxy: 'off' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  const content = '<img src="http://example.com/a.png">'
  const expected = await parser.parseRaw(content)
  assert.notStrictEqual(expected, content)

  const cache = fakes.postCache.getOrCreate()
  cache.set('5|default', content)
  cache.set('https://other.example/post/6|default', content)
  cache.set('5|activitypub.note', content)
  assert.deepStrictEqual([...fakes.cachedPosts.values()], [expected, expected, content])

  const post = { pid: 5, content }
  fakes.sockets.in('topic_1').emit('event:post_edited', { post, topic: {} })
  fakes.sockets.in('topic_1').emit('event:other', { post })
  assert.deepStrictEqual(fakes.emitted, [
    ['topic_1', 'event:post_edited', { post: { pid: 5, content: expected }, topic: {} }],
    ['topic_1', 'event:other', { post }],
  ])
})

test('does not proxy images from the forum itself', async () => {
  await saveSettings({ host: 'https://camo.example.org/', key: 'a', https: 'on', useCamoProxy: 'off' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  const own = '<img src="https://forum.example.com/assets/uploads/a.png">'
  assert.strictEqual(await parser.parseRaw(own), own)
  assert.match(await parser.parseRaw('<img src="https://example.com/a.png">'), /camo\.example\.org/)
})

test('refuses privileged ports and NodeBB\'s own port', async () => {
  await saveSettings({ key: 'k', useCamoProxy: 'off' })

  for (const port of ['80', '4567', '70000', 'abc']) {
    await assert.rejects(fakes.socketAdmin.settings.syncCamo(admin, { port }), /error-port/, port)
  }

  fakes.config.port = ['5000', '5001']
  try {
    await assert.rejects(fakes.socketAdmin.settings.syncCamo(admin, { port: '5001' }), /error-port/)
    // 4567 is only NodeBB's port when nothing else is set.
    await fakes.socketAdmin.settings.syncCamo(admin, { port: '4567' })
    assert.strictEqual((await fakes.socketAdmin.settings.getCamo(admin)).port, 4567)
  } finally {
    delete fakes.config.port
  }

  // A bad port saved earlier is reported when the form is saved again.
  await fakes.db.setObject('camo:private', { port: '4567' })
  await assert.rejects(fakes.socketAdmin.settings.syncCamo(admin, { port: '4567' }), /error-port/)

  // A blank port means the default.
  await fakes.socketAdmin.settings.syncCamo(admin, { port: '' })
  assert.strictEqual((await fakes.socketAdmin.settings.getCamo(admin)).port, 8082)
  await settle()
})

test('reports a host that is not a web address', async () => {
  await saveSettings({ host: 'my camo', key: 'k', useCamoProxy: 'off' })
  await assert.rejects(fakes.socketAdmin.settings.syncCamo(admin, {}), /error-host/)

  await saveSettings({ host: 'camo.example.org', key: 'k', useCamoProxy: 'off' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()
})

test('applies the normal settings even if the port is refused', async () => {
  const image = '<img src="http://img.example.org/a.png">'
  await saveSettings({ host: 'https://before.example.org/', key: 'k' })
  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  await saveSettings({ host: 'https://after.example.org/', key: 'k' })
  await assert.rejects(fakes.socketAdmin.settings.syncCamo(admin, { port: '80' }), /error-port/)
  await settle()

  assert.match(await parser.parseRaw(image), /https:\/\/after\.example\.org\//)
})

test('does not start go-camo on NodeBB\'s own port, even if one was saved', async () => {
  await saveSettings({ key: 'k', useCamoProxy: 'on' })
  await fakes.db.setObject('camo:private', { bin: '/opt/go-camo', args: '', port: '4567', migrated: '1' })

  await fakes.socketAdmin.settings.syncCamo(admin, {})
  await settle()

  assert.strictEqual(spawned.length, 0)
})
