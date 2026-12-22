'use strict'

const assert = require('node:assert')
const childProcess = require('child_process')
const { EventEmitter } = require('events')
const fs = require('fs')
const path = require('path')
const { test, afterEach } = require('node:test')

const { baseDir, fakes } = require('./helpers')

const realSpawn = childProcess.spawn

// Replace spawn before lib/server.js picks it up.
const spawned = []
let noStreams = false
childProcess.spawn = (bin, args, options) => {
  if (bin === '/spawn-throws') throw new TypeError('The argument \'options.env\' must be a string without null bytes')
  const child = new EventEmitter()
  if (!noStreams) { // As when the system is out of file descriptors.
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
  }
  child.exitCode = null
  child.killed = false
  child.pid = 2 ** 30 // Higher than any real process id.
  child.kill = (signal) => {
    child.killed = true
    child.signal = signal
    setImmediate(() => child.emit('exit', null, signal)) // Asynchronous, like a real process.
  }
  spawned.push({ bin, args, options, child })
  return child
}

let server = require('../lib/server')

// Stands for a new NodeBB process.
const reload = () => {
  delete require.cache[require.resolve('../lib/server')]
  server = require('../lib/server')
}

afterEach(() => {
  server.killWorker()
  spawned.length = 0
})

test('starts go-camo on loopback, with the key in the environment', () => {
  server.startProxy({ key: 'secret', port: '9001', bin: '/opt/go-camo', args: ['--max-size=1024'] })

  assert.strictEqual(spawned.length, 1)
  const { bin, args, options } = spawned[0]
  assert.strictEqual(bin, '/opt/go-camo')
  // go-camo before 3.0 doesn't read the address from the environment.
  assert.deepStrictEqual(args, ['--listen=127.0.0.1:9001', '--max-size=1024'])
  assert.strictEqual(options.env.GOCAMO_HMAC, 'secret')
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
  assert.deepStrictEqual(spawned[5].args, ['--listen=127.0.0.1:8082', '--verbose'])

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

const pidFile = path.join(baseDir, 'go-camo', 'go-camo.4567.pid')

// Something that keeps running, noted in the pid file the way an earlier NodeBB
// would have. The real start time of its process, as Linux and ps give it.
const startLeftover = async (t) => {
  const child = realSpawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  await new Promise(resolve => child.once('spawn', resolve))

  const { pid } = child
  const started = process.platform === 'linux'
    ? fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ')[21]
    : childProcess.execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).trim()
  return { pid, started, exited: new Promise(resolve => child.once('exit', (code, signal) => resolve(signal))) }
}

const savePid = saved => {
  fs.mkdirSync(path.dirname(pidFile), { recursive: true })
  fs.writeFileSync(pidFile, JSON.stringify(saved))
}

test('stops a go-camo left running by a NodeBB that was killed', { skip: process.platform === 'win32' }, async (t) => {
  const { pid, started, exited } = await startLeftover(t)
  savePid({ pid, started })

  reload()
  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })

  assert.strictEqual(await exited, 'SIGTERM')
  assert.strictEqual(spawned.length, 1)
})

test('leaves the process alone if the id now belongs to something else', { skip: process.platform === 'win32' }, async (t) => {
  const { pid, exited } = await startLeftover(t)
  savePid({ pid, started: '1' })

  reload()
  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })

  assert.strictEqual(await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 200, 'running'))]), 'running')
})

test('leaves the go-camo of a newer NodeBB alone', { skip: process.platform === 'win32' }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  reload()
  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })

  // The new NodeBB stops ours and starts its own.
  const { pid, started, exited } = await startLeftover(t)
  savePid({ pid, started })
  spawned[0].child.emit('exit', 0, null)

  t.mock.timers.tick(2000)
  assert.strictEqual(spawned.length, 1)
  server.killWorker()
  assert.strictEqual(process.kill(pid, 0), true)

  // It was only there for a moment, so go on with ours.
  server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })
  savePid({ pid, started })
  spawned[1].child.emit('exit', 0, null)
  t.mock.timers.tick(2000)
  assert.strictEqual(spawned.length, 2)
  process.kill(pid)
  await exited
  t.mock.timers.tick(2000)
  assert.strictEqual(spawned.length, 3)
})

test('saves the id of the go-camo it starts, in a file for this forum', (t) => {
  t.after(() => { delete fakes.config.port })
  server.startProxy({ key: 'a', port: 8082, bin: '/opt/go-camo' })
  assert.strictEqual(JSON.parse(fs.readFileSync(pidFile, 'utf8')).pid, spawned[0].child.pid)

  fakes.config.port = 5000
  server.startProxy({ key: 'a', port: 8083, bin: '/opt/go-camo' })
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(baseDir, 'go-camo', 'go-camo.5000.pid'), 'utf8')).pid, spawned[1].child.pid)
})

test('tells whether go-camo started', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const start = () => server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' })
  const last = () => spawned[spawned.length - 1].child

  // Nothing to wait for.
  assert.strictEqual(await server.isStarted(), false)

  // Still running after a moment.
  start()
  t.mock.timers.tick(1000)
  assert.strictEqual(await server.isStarted(), true)

  // The executable isn't there.
  start()
  last().emit('error', Object.assign(new Error('spawn go-camo ENOENT'), { code: 'ENOENT' }))
  assert.strictEqual(await server.isStarted(), false)

  // Stops at once, and again on the first retry.
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['Date'] })
  const count = spawned.length
  start()
  last().emit('exit', 1, null)
  const started = server.isStarted()
  while (spawned.length < count + 2) await new Promise(resolve => setTimeout(resolve, 50))
  last().emit('exit', 1, null)
  assert.strictEqual(await started, false)
})

test('a process without output streams does not throw', () => {
  noStreams = true
  try {
    assert.doesNotThrow(() => server.startProxy({ key: 'a', port: 8082, bin: 'go-camo' }))
  } finally {
    noStreams = false
  }
})

test('a spawn that throws is logged, not thrown', () => {
  assert.doesNotThrow(() => server.startProxy({ key: 'k\u0000', port: 8082, bin: '/spawn-throws' }))
  assert.strictEqual(spawned.length, 0)
})
