const { info, warn } = require('./logger')

const { spawn, execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const nconf = require.main.require('nconf')

// The go-camo child process (https://github.com/cactus/go-camo).
let proxy = null
let proxyStarted = 0

// Retry state for when go-camo dies on its own. Usually that's a NodeBB
// restart, where the new go-camo starts before the old one frees the port.
const MAX_RETRIES = 5
const RETRY_DELAY = 2000
const STABLE_AFTER = 10000
const STARTED_AFTER = 1000
let retries = 0
let retryTimer = null
let checkedLeftover = false

// A NodeBB that is killed outright (out of memory, kill -9) can't stop its
// go-camo, which then keeps the port and its old settings. So we save the
// process id, and the next NodeBB stops what was left running. The file is named
// after NodeBB's port, as several forums can run from one folder.
const pidFile = () => path.join(nconf.get('base_dir'), 'go-camo', `go-camo.${[].concat(nconf.get('port') || 4567)[0]}.pid`)

// When a process started, or '' if there's none with this id. The system reuses
// ids, but the start time tells them apart.
const startTimeOf = pid => {
  try {
    if (process.platform === 'linux') {
      // The 22nd field. The 2nd is the program's name in brackets, which can have
      // spaces in it.
      return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\)/s, '').trim().split(' ')[19]
    }
    const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], options).trim()
  } catch (err) {
    return ''
  }
}

const savePid = pid => {
  try {
    fs.mkdirSync(path.dirname(pidFile()), { recursive: true })
    fs.writeFileSync(pidFile(), JSON.stringify({ pid, started: startTimeOf(pid) }))
  } catch (err) {
    warn('C', `Couldn't save go-camo's process id: ${err.message}`)
  }
}

const readPid = () => {
  try {
    return JSON.parse(fs.readFileSync(pidFile(), 'utf8'))
  } catch (err) {
    return null
  }
}

// Whether the go-camo from the pid file is still there.
const isRunning = saved => !!saved && Number.isInteger(saved.pid) && saved.pid > 1 && !!saved.started && startTimeOf(saved.pid) === saved.started

const stopLeftover = () => {
  const saved = readPid()
  if (!isRunning(saved)) return

  info('C', `Stopping a go-camo left running by an earlier NodeBB (process ${saved.pid}).`)
  try {
    process.kill(saved.pid, 'SIGTERM')
  } catch (err) {
    warn('C', `Couldn't stop it: ${err.message}`)
  }
}

// Start the internal proxy.
//   key:  HMAC key shared with the url signer.
//   port: port to listen on (loopback only, put a reverse proxy in front).
//   bin:  go-camo executable, a full path or a name on the PATH.
//   args: extra command line arguments for go-camo.
const startProxy = ({ key, port, bin, args = [] }) => {
  // Only start on primary node.
  if (!(nconf.get('runJobs'))) return

  // Kill any existing proxy.
  killWorker()
  retries = 0

  if (!key) return warn('C', 'Not starting go-camo: no key is set.')

  spawnProxy({ key, port: parseInt(port, 10) || 8082, bin: bin || 'go-camo', args })
}

const spawnProxy = ({ key, port, bin, args }) => {
  info('C', `Starting go-camo on 127.0.0.1:${port}...`)

  // The key is passed in the environment so it does not show up in the process list.
  let child
  try {
    // go-camo before 3.0 only takes the address as an argument. It comes first, as
    // the last one wins and the admin's own arguments may set another.
    child = spawn(bin, [`--listen=127.0.0.1:${port}`, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GOCAMO_HMAC: key },
    })
  } catch (err) {
    // Such as a key with a NUL character in it.
    return warn('C', `Error starting go-camo: ${err.message}`)
  }

  const started = Date.now()
  proxy = child
  proxyStarted = started
  if (child.pid) savePid(child.pid)

  const log = (logger) => (data) => String(data).split('\n').filter(Boolean).forEach(line => logger('CP', line))

  // There are no streams when the system is out of file descriptors. The error
  // event below then says so.
  child.stdout?.on('data', log(info))
  child.stderr?.on('data', log(info)) // go-camo logs to stderr.

  child.once('error', (err) => {
    if (err.code === 'ENOENT') {
      warn('C', `Can't find the go-camo executable "${bin}". Fix the path in the plugin settings, or clear it to let the plugin download go-camo.`)
    } else {
      warn('C', `Error starting go-camo: ${err.message}`)
    }
    if (proxy === child) proxy = null
  })

  child.once('exit', (code, signal) => {
    info('C', `go-camo exited (${signal || code}).`)

    // Stopped on purpose, or replaced by a newer one.
    if (proxy !== child) return
    proxy = null

    if (Date.now() - started > STABLE_AFTER) retries = 0
    if (retries >= MAX_RETRIES) return warn('C', 'go-camo keeps crashing, giving up. Save the plugin settings to try again.')

    retries++
    info('C', `Restarting go-camo in ${RETRY_DELAY / 1000}s (attempt ${retries} of ${MAX_RETRIES}).`)

    // During a restart, the new NodeBB can start its go-camo while this one is
    // still shutting down. Leave that one alone.
    const restart = () => {
      retryTimer = null
      const saved = readPid()
      if (saved && saved.pid !== child.pid && isRunning(saved)) {
        retryTimer = setTimeout(restart, RETRY_DELAY)
      } else {
        spawnProxy({ key, port, bin, args })
      }
    }
    retryTimer = setTimeout(restart, RETRY_DELAY)
  })
}

const killWorker = () => {
  clearTimeout(retryTimer)
  retryTimer = null

  // Only once: any later one belongs to a newer NodeBB.
  if (!checkedLeftover) {
    checkedLeftover = true
    stopLeftover()
  }

  if (!proxy) return
  if (proxy.exitCode === null && !proxy.killed) {
    info('C', 'Stopping go-camo.')
    proxy.kill('SIGTERM')
  }
  proxy = null
}

// Whether go-camo got going. With an argument it doesn't know, or a port that's
// taken, it stops right away, so one that runs for a moment is fine. Wait for one
// retry, as the port may only just be getting free.
const isStarted = async () => {
  for (let i = 0; i < 100; i++) {
    if (proxy && Date.now() - proxyStarted >= STARTED_AFTER) {
      // If NodeBB was too busy to notice that go-camo stopped, it does so now.
      const child = proxy
      await new Promise(resolve => setImmediate(resolve))
      if (proxy === child) return true
    }
    if (retries > 1 || (!proxy && !retryTimer)) return false
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}

exports.isStarted = isStarted
exports.killWorker = killWorker
exports.startProxy = startProxy
