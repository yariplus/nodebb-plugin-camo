'use strict'

const assert = require('node:assert')
const { test, beforeEach } = require('node:test')

const { fakes } = require('./helpers')

const store = require('../lib/settings')

beforeEach(() => {
  fakes.db.objects.clear()
  fakes.settingsSet.length = 0
})

test('reads the flat hash saved by the admin page', async () => {
  await fakes.db.setObject('settings:camo', { host: ' https://camo.example.org/ ', key: 'k', https: 'on', useCamoProxy: 'off', port: '9000', maxSize: '5' })

  assert.deepStrictEqual(await store.get(), {
    host: 'https://camo.example.org/', key: 'k', https: true, useCamoProxy: false, port: 9000, maxSize: 5,
  })
})

test('uses defaults when nothing is saved', async () => {
  assert.deepStrictEqual(await store.get(), {
    host: '', key: '', https: false, useCamoProxy: false, port: 8082, maxSize: 20,
  })
})

test('"off" is off', () => {
  assert.strictEqual(store.isOn('off'), false)
  assert.strictEqual(store.isOn(''), false)
  assert.strictEqual(store.isOn(0), false)
  assert.strictEqual(store.isOn('on'), true)
  assert.strictEqual(store.isOn(1), true)
})

test('migrates settings saved by 2.0.0 and moves the executable to the private store', async () => {
  await fakes.db.setObject('settings:camo', {
    v: '1.0.0',
    _: JSON.stringify({ host: 'https://camo.example.org/', key: 'k', https: 1, useCamoProxy: true, port: 8083, bin: '/opt/go-camo', sslCert: '/c.pem' }),
  })

  assert.deepStrictEqual(await store.get(), {
    host: 'https://camo.example.org/', key: 'k', https: true, useCamoProxy: true, port: 8083, maxSize: 20,
  })

  const saved = await fakes.db.getObject('settings:camo')
  assert.strictEqual(saved._, undefined)
  assert.strictEqual(saved.v, undefined)
  assert.strictEqual(saved.sslCert, '/c.pem')
  assert.strictEqual(saved.https, 'on')
  assert.deepStrictEqual(fakes.settingsSet.map(s => [s.quiet, s.clear]), [[true, true]])

  assert.deepStrictEqual(await store.getPrivate(), { bin: '/opt/go-camo', args: '' })
})

test('keeps the executable out of the settings hash', async () => {
  await store.setPrivate({ bin: ' /usr/bin/go-camo ', args: ' --timeout=5s ' })

  assert.deepStrictEqual(await store.getPrivate(), { bin: '/usr/bin/go-camo', args: '--timeout=5s' })
  assert.strictEqual(await fakes.db.getObject('settings:camo'), null)
})

test('splits extra arguments on whitespace', () => {
  assert.deepStrictEqual(store.splitArgs('  --timeout=5s   --verbose '), ['--timeout=5s', '--verbose'])
  assert.deepStrictEqual(store.splitArgs(''), [])
})

test('only takes the executable from old settings once, at the first read', async () => {
  // The first read, at startup, finds nothing to migrate.
  await store.get()

  // Later, someone with only admin:settings writes an old style `_` field.
  await fakes.db.setObject('settings:camo', { _: JSON.stringify({ host: 'https://camo.example.org/', key: 'k', bin: '/bin/false' }) })

  assert.strictEqual((await store.get()).host, 'https://camo.example.org/')
  assert.deepStrictEqual(await store.getPrivate(), { bin: '', args: '' })
})
