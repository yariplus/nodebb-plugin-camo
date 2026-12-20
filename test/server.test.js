'use strict'

const assert = require('node:assert')
const childProcess = require('child_process')
const { EventEmitter } = require('events')
const { test, afterEach } = require('node:test')

require('./helpers')

// Replace spawn before lib/server.js picks it up.
const spawned = []
childProcess.spawn = (bin, args, options) => {
  if (bin === '/spawn-throws') throw new TypeError('The argument \'options.env\' must be a string without null bytes')
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.killed = false
  child.kill = (signal) => {
    child.killed = true
    child.signal = signal
    setImmediate(() => child.emit('exit', null, signal)) // Asynchronous, like a real process.
  }
  spawned.push({ bin, args, options, child })
  return child
}

const server = require('../lib/server')

afterEach(() => {
  server.killWorker()
  spawned.length = 0
})

test('starts go-camo on loopback, with the key in the environment', () => {
  server.startProxy({ key: 'secret', port: '9001', bin: '/opt/go-camo', args: ['--max-size=1024'] })

  assert.strictEqual(spawned.length, 1)
  const { bin, args, options } = spawned[0]
  assert.strictEqual(bin, '/opt/go-camo')
  assert.deepStrictEqual(args, ['--max-size=1024'])
  assert.strictEqual(options.env.GOCAMO_HMAC, 'secret')
  assert.strictEqual(options.env.GOCAMO_LISTEN, '127.0.0.1:9001')
  assert.ok(!args.some(arg => arg.includes('secret')))
})

test('does not start without a key', () => {
  server.startProxy({ key: '', port: 8082, bin: 'go-camo' })

  assert.strictEqual(spawned.length, 0)
})

test('stops the old go-camo before starting a new one', () => {
  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })
  server.startProxy({ key: 'b', port: 8082, bin: 'go-camo' })

  assert.strictEqual(spawned.length, 2)
  assert.strictEqual(spawned[0].child.signal, 'SIGTERM')
  assert.strictEqual(spawned[1].child.killed, false)
})

test('restarts go-camo when it exits on its own, then gives up', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })

  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo', args: ['--verbose'] })

  for (let i = 0; i < 5; i++) {
    spawned[spawned.length - 1].child.emit('exit', 1, null)
    t.mock.timers.tick(2000)
  }
  assert.strictEqual(spawned.length, 6)
  assert.deepStrictEqual(spawned[5].args, ['--verbose'])

  spawned[5].child.emit('exit', 1, null)
  t.mock.timers.tick(2000)
  assert.strictEqual(spawned.length, 6)
})

test('a stopped go-camo is not restarted', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })

  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })
  server.killWorker()
  t.mock.timers.tick(5000)

  assert.strictEqual(spawned.length, 1)
})

test('a spawn that throws is logged, not thrown', () => {
  assert.doesNotThrow(() => server.startProxy({ key: 'k\u0000', port: 8082, bin: '/spawn-throws' }))
  assert.strictEqual(spawned.length, 0)
})
