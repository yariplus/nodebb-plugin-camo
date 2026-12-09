// Fetches a go-camo release (https://github.com/cactus/go-camo) for the
// internal proxy, so the admin does not have to install it by hand.
//
// The release archive is checked against the SHA256 pinned below before
// anything is unpacked, and only the go-camo executable is written to disk.

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const nconf = require.main.require('nconf')

const { info } = require('./logger')

const VERSION = '3.1'
const BUILD = 'go1273'

// From the SHA256 file published with the v3.1 release.
// Keyed by `${process.platform}-${process.arch}`.
const RELEASES = {
  'darwin-arm64': { target: 'darwin-arm64', sha256: '2be5664b6627a80a23dda3efdc611c6cde280068962760d0046929df8bdf6fa0' },
  'freebsd-x64': { target: 'freebsd-amd64', sha256: 'a205e9cec9da2a56990d50e3b1905730070daa04e96088f4cb5e8289dfb44dcc' },
  'linux-x64': { target: 'linux-amd64', sha256: '021c8edcf884dc0f618b8f3ed6de0ce7bf8976697940523e9ca7e263bd769505' },
  'linux-arm64': { target: 'linux-arm64', sha256: 'e29660f499a071aac7c140f1ea0c7578b138510e805b0d641669c9daacf6a2f6' },
  'win32-x64': { target: 'windows-amd64', sha256: '5435f76c77379da4d11ce10ab13c6fa250f2e6aac25c3c3e5df01bc67c1b8941' },
}

const MAX_ARCHIVE_SIZE = 64 * 1024 * 1024
const DOWNLOAD_TIMEOUT = 120000

const platform = `${process.platform}-${process.arch}`
const exeName = process.platform === 'win32' ? 'go-camo.exe' : 'go-camo'

// Kept in NodeBB's own folder and not in the plugin's, so it survives the
// plugin being updated or reinstalled. One folder per go-camo version.
const binDir = () => path.join(nconf.get('base_dir'), 'go-camo', VERSION)
const binPath = () => path.join(binDir(), exeName)

const isSupported = () => !!RELEASES[platform]

const isInstalled = () => {
  try {
    return fs.statSync(binPath()).size > 0
  } catch (err) {
    return false
  }
}

// Returns the contents of the first regular file in a tar archive whose
// base name is `name`, or null.
const extractFromTar = (tar, name) => {
  const text = (start, length) => {
    const field = tar.subarray(start, start + length)
    const end = field.indexOf(0)
    return field.toString('utf8', 0, end === -1 ? length : end)
  }

  for (let offset = 0; offset + 512 <= tar.length;) {
    const entryName = text(offset, 100)
    if (!entryName) break // End of archive.

    const size = parseInt(text(offset + 124, 12).trim(), 8) || 0
    const type = text(offset + 156, 1)
    const prefix = text(offset + 345, 155)
    const fullName = prefix ? `${prefix}/${entryName}` : entryName
    const start = offset + 512

    if ((type === '0' || type === '') && path.posix.basename(fullName) === name) {
      if (start + size > tar.length) throw new Error('The go-camo archive is truncated.')
      return tar.subarray(start, start + size)
    }

    offset = start + Math.ceil(size / 512) * 512
  }

  return null
}

const download = async () => {
  const release = RELEASES[platform]
  const file = `go-camo-${VERSION}.${BUILD}.${release.target}.tar.gz`
  const url = `https://github.com/cactus/go-camo/releases/download/v${VERSION}/${file}`

  info('C', `Downloading go-camo ${VERSION} from ${url}`)

  let archive
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) })
    if (!response.ok) throw new Error(`the server answered ${response.status}`)
    if (Number(response.headers.get('content-length')) > MAX_ARCHIVE_SIZE) throw new Error('the file is larger than expected')
    archive = Buffer.from(await response.arrayBuffer())
  } catch (err) {
    throw new Error(`Could not download go-camo (${err.message}). Download it from https://github.com/cactus/go-camo/releases and set its location in the plugin settings.`)
  }

  const digest = crypto.createHash('sha256').update(archive).digest('hex')
  if (archive.length > MAX_ARCHIVE_SIZE || digest !== release.sha256) {
    throw new Error(`The downloaded go-camo archive does not match its expected checksum, so it was not installed. (${file}: got ${digest})`)
  }

  const exe = extractFromTar(zlib.gunzipSync(archive), exeName)
  if (!exe) throw new Error(`The go-camo archive does not contain ${exeName}.`)

  // Write next to the final location, then rename, so that a half written
  // file is never run and several NodeBB processes cannot clobber each other.
  const dir = binDir()
  const temp = path.join(dir, `${exeName}.${process.pid}.tmp`)
  await fs.promises.mkdir(dir, { recursive: true })
  try {
    await fs.promises.writeFile(temp, exe, { mode: 0o755 })
    await fs.promises.rename(temp, binPath())
  } catch (err) {
    await fs.promises.rm(temp, { force: true })
    throw new Error(`Could not save go-camo to ${dir} (${err.message}).`)
  }

  info('C', `go-camo ${VERSION} saved to ${binPath()}`)
}

let pending = null

// Resolves with the path of the managed go-camo executable, downloading it
// first if it is not there yet. `downloaded` says whether this call fetched it.
const ensureBinary = async () => {
  if (isInstalled()) return { path: binPath(), version: VERSION, downloaded: false }

  if (!isSupported()) {
    throw new Error(`go-camo does not publish a build for this platform (${platform}). Install it yourself and set its location in the plugin settings.`)
  }

  if (!pending) pending = download().finally(() => { pending = null })
  await pending

  return { path: binPath(), version: VERSION, downloaded: true }
}

exports.ensureBinary = ensureBinary
exports.extractFromTar = extractFromTar
exports.VERSION = VERSION
