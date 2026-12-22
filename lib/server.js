const { info, warn } = require('./logger')

const { spawn, execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const nconf = require.main.require('nconf')

// The go-camo child process (https://github.com/cactus/go-camo).
let proxy = null

// Retry state for when go-camo dies on its own. Usually that's a NodeBB
// restart, where the new go-camo starts before the old one frees the port.
const MAX_RETRIES = 5
const RETRY_DELAY = 2000
const STABLE_AFTER = 10000
let retries = 0
let retryTimer = null
let checkedLeftover = false

// A NodeBB that is killed outright (out of memory, kill -9) can't stop its
// go-camo, which then keeps the port and its old settings. So we save the
// process id, and the next NodeBB stops what was left running.
const pidFile = () => path.join(nconf.get('base_dir'), 'go-camo', 'go-camo.pid')

const savePid = (pid, bin) => {
  try {
    fs.mkdirSync(path.dirname(pidFile()), { recursive: true })
    fs.writeFileSync(pidFile(), JSON.stringify({ pid, bin }))
  } catch (err) {
    warn('C', `Couldn't save go-camo's process id: ${err.message}`)
  }
}

// The command line of a running process, or '' if there's none with this id.
const commandOf = pid => {
  try {
    if (process.platform === 'linux') return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (err) {
    return ''
  }
}

const readPid = () => {
  try {
    return JSON.parse(fs.readFileSync(pidFile(), 'utf8'))
  } catch (err) {
    return null
  }
}

// Whether the go-camo from the pid file is still there. The system may have
// given its id to some other program by now.
const isRunning = saved => !!saved && Number.isInteger(saved.pid) && saved.pid > 1 && !!saved.bin && commandOf(saved.pid).includes(saved.bin)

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

  const started = Date.now()

  // The key is passed in the environment so it does not show up in the process list.
  let child
  try {
    child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, {
        GOCAMO_HMAC: key,
        GOCAMO_LISTEN: `127.0.0.1:${port}`,
      }),
    })
  } catch (err) {
    // Such as a key with a NUL character in it.
    return warn('C', `Error starting go-camo: ${err.message}`)
  }

  proxy = child
  if (child.pid) savePid(child.pid, bin)

  const log = (logger) => (data) => String(data).split('\n').filter(Boolean).forEach(line => logger('CP', line))

  child.stdout.on('data', log(info))
  child.stderr.on('data', log(info)) // go-camo logs to stderr.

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

exports.killWorker = killWorker
exports.startProxy = startProxy
