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
    host: 'https://camo.example.org/', key: 'k', https: true, useCamoProxy: false, maxSize: 5,
  })
  // The port that used to be a normal setting moves to the private store.
  assert.strictEqual((await store.getPrivate()).port, 9000)
})

test('uses defaults when nothing is saved', async () => {
  assert.deepStrictEqual(await store.get(), {
    host: '', key: '', https: false, useCamoProxy: false, maxSize: 20,
  })
  assert.deepStrictEqual(await store.getPrivate(), { bin: '', args: '', port: 8082 })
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
    host: 'https://camo.example.org/', key: 'k', https: true, useCamoProxy: true, maxSize: 20,
  })

  const saved = await fakes.db.getObject('settings:camo')
  assert.strictEqual(saved._, undefined)
  assert.strictEqual(saved.v, undefined)
  assert.strictEqual(saved.sslCert, '/c.pem')
  assert.strictEqual(saved.https, 'on')
  assert.deepStrictEqual(fakes.settingsSet.map(s => s.quiet), [true])

  assert.deepStrictEqual(await store.getPrivate(), { bin: '/opt/go-camo', args: '', port: 8083 })
})

test('settings stay readable by other processes at every step of the migration', async (t) => {
  const objects = fakes.db.objects
  const old = { host: 'https://camo.example.org/', key: 'k', https: 1, useCamoProxy: 1, port: 8083, bin: '/opt/go-camo' }
  objects.set('settings:camo', { v: '1.0.0', _: JSON.stringify(old) })

  // Take a copy of the database after each write.
  const steps = []
  const snapshot = () => steps.push(structuredClone([...objects]))
  const watch = (target, name) => {
    const write = target[name]
    t.mock.method(target, name, async (...args) => {
      const result = await write(...args)
      snapshot()
      return result
    })
  }
  watch(fakes.db, 'setObject')
  watch(fakes.db, 'deleteObjectFields')
  t.mock.method(objects, 'delete', (key) => {
    Map.prototype.delete.call(objects, key)
    snapshot()
  })

  const expected = await store.get()
  t.mock.restoreAll()
  assert.ok(steps.length > 1)

  // Another process starting at that moment, or NodeBB starting again after
  // being stopped there.
  for (const step of steps) {
    objects.clear()
    step.forEach(([key, value]) => objects.set(key, value))
    assert.deepStrictEqual(await store.get(), expected)
    assert.deepStrictEqual(await store.getPrivate(), { bin: '/opt/go-camo', args: '', port: 8083 })
  }
})

test('keeps the executable out of the settings hash', async () => {
  await store.setPrivate({ bin: ' /usr/bin/go-camo ', args: ' --timeout=5s ', port: '9005' })

  assert.deepStrictEqual(await store.getPrivate(), { bin: '/usr/bin/go-camo', args: '--timeout=5s', port: 9005 })
  assert.strictEqual(await fakes.db.getObject('settings:camo'), null)
})

test('splits extra arguments on whitespace', () => {
  assert.deepStrictEqual(store.splitArgs('  --timeout=5s   --verbose '), ['--timeout=5s', '--verbose'])
  assert.deepStrictEqual(store.splitArgs(''), [])
})

test('keeps quoted arguments together', () => {
  assert.deepStrictEqual(store.splitArgs('--user-agent="My forum" -H \'X-A: b c\' "--server-name=a b"'), ['--user-agent=My forum', '-H', 'X-A: b c', '--server-name=a b'])
  assert.deepStrictEqual(store.splitArgs('--server-name="" --user-agent=it\'s'), ['--server-name=', '--user-agent=it\'s'])
})

test('adds https:// to a host saved without it, and trims the key', () => {
  const host = value => store.normalize({ host: value }).host

  assert.strictEqual(host('camo.example.org'), 'https://camo.example.org')
  assert.strictEqual(host('camo.example.org:8443/x/'), 'https://camo.example.org:8443/x/')
  assert.strictEqual(host('http://camo.example.org/'), 'http://camo.example.org/')
  assert.strictEqual(host('ftp://camo.example.org/'), 'ftp://camo.example.org/')
  assert.strictEqual(host('https:/camo.example.org/'), 'https:/camo.example.org/')
  assert.strictEqual(host(''), '')
  assert.strictEqual(store.normalize({ key: ' k ' }).key, 'k')
})

test('only takes the executable and port from old settings once, at the first read', async () => {
  // The first read, at startup, finds nothing to migrate.
  await store.get()

  // Later, someone with only admin:settings writes an old style `_` field,
  // or a port in the settings hash.
  await fakes.db.setObject('settings:camo', { _: JSON.stringify({ host: 'https://camo.example.org/', key: 'k', bin: '/bin/false', port: 4567 }) })

  assert.strictEqual((await store.get()).host, 'https://camo.example.org/')
  assert.deepStrictEqual(await store.getPrivate(), { bin: '', args: '', port: 8082 })

  await fakes.db.setObject('settings:camo', { port: '4567' })
  await store.get()
  assert.strictEqual((await store.getPrivate()).port, 8082)
})

test('only accepts unprivileged ports', () => {
  assert.strictEqual(store.parsePort('8082'), 8082)
  assert.strictEqual(store.parsePort(' 9000 '), 9000)
  assert.strictEqual(store.parsePort(65535), 65535)
  for (const bad of ['80', '1023', '65536', '1e4', '8082abc', '-1', '', null, undefined]) {
    assert.strictEqual(store.parsePort(bad), null, String(bad))
  }
})

test('caps the size limit so go-camo gets a plain number', async () => {
  await fakes.db.setObject('settings:camo', { maxSize: '99999999999999999999' })

  assert.strictEqual((await store.get()).maxSize, store.MAX_MAX_SIZE)
})

test('reads the size limit as a number field sends it', () => {
  const size = maxSize => store.normalize({ maxSize }).maxSize

  assert.strictEqual(size('1e3'), 1000)
  assert.strictEqual(size('0'), 0)
  // Rounding down to 0 would mean no limit.
  assert.strictEqual(size('0.5'), 1)
  for (const bad of ['', ' ', '-1', 'abc', undefined]) assert.strictEqual(size(bad), store.DEFAULT_MAX_SIZE, String(bad))
})
