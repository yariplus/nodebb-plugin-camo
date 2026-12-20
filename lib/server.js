const { info, warn } = require('./logger')

const { spawn } = require('child_process')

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
    retryTimer = setTimeout(() => spawnProxy({ key, port, bin, args }), RETRY_DELAY)
  })
}

const killWorker = (data, callback = () => {}) => {
  clearTimeout(retryTimer)
  if (proxy && proxy.exitCode === null && !proxy.killed) {
    info('C', 'Stopping go-camo.')
    proxy.kill('SIGTERM')
  }
  proxy = null
  callback()
}

exports.killWorker = killWorker
exports.startProxy = startProxy
