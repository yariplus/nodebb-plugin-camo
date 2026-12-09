'use strict'

const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const { test } = require('node:test')

const { baseDir } = require('./helpers')

const download = require('../lib/download')

// One ustar entry: a 512 byte header, then the contents padded to 512 bytes.
const tarEntry = (name, contents, { type = '0', prefix = '' } = {}) => {
  const header = Buffer.alloc(512)

  header.write(name, 0)
  header.write(contents.length.toString(8).padStart(11, '0'), 124)
  header.write(type, 156)
  header.write(prefix, 345)

  const body = Buffer.alloc(Math.ceil(contents.length / 512) * 512)
  contents.copy(body)

  return Buffer.concat([header, body])
}

const tar = (...entries) => Buffer.concat([...entries, Buffer.alloc(1024)])

const exe = Buffer.from('#!/bin/sh\necho go-camo\n'.repeat(40))
const installed = path.join(baseDir, 'go-camo', download.VERSION)

test('extracts a file from a tar archive by its base name', () => {
  const archive = tar(
    tarEntry('go-camo-3.1/', Buffer.alloc(0), { type: '5' }),
    tarEntry('go-camo-3.1/README.md', Buffer.from('readme')),
    tarEntry('go-camo-3.1/bin/go-camo', exe)
  )

  assert.ok(download.extractFromTar(archive, 'go-camo').equals(exe))
  assert.strictEqual(download.extractFromTar(archive, 'README.md').toString(), 'readme')
})

test('reads the ustar prefix field for long paths', () => {
  const archive = tar(tarEntry('go-camo', exe, { prefix: 'go-camo-3.1/bin' }))

  assert.ok(download.extractFromTar(archive, 'go-camo').equals(exe))
})

test('skips directories and files with other names', () => {
  const archive = tar(
    tarEntry('go-camo', Buffer.alloc(0), { type: '5' }),
    tarEntry('bin/go-camo-url', exe)
  )

  assert.strictEqual(download.extractFromTar(archive, 'go-camo'), null)
})

test('refuses a truncated archive', () => {
  const archive = tar(tarEntry('go-camo', exe)).subarray(0, 512 + 100)

  assert.throws(() => download.extractFromTar(archive, 'go-camo'), /truncated/)
})

// The remaining tests replace fetch, so nothing is downloaded.
const withFetch = async (fake, run) => {
  const real = global.fetch
  global.fetch = fake
  try {
    await run()
  } finally {
    global.fetch = real
  }
}

const supported = ['darwin-arm64', 'freebsd-x64', 'linux-x64', 'linux-arm64', 'win32-x64'].includes(`${process.platform}-${process.arch}`)

test('does not install an archive with the wrong checksum', { skip: !supported }, async () => {
  const archive = zlib.gzipSync(tar(tarEntry('go-camo', exe), tarEntry('go-camo.exe', exe)))

  await withFetch(async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => archive }), async () => {
    await assert.rejects(download.ensureBinary(), /does not match its expected checksum/)
  })

  assert.strictEqual(fs.existsSync(installed), false)
})

test('reports a failed download and installs nothing', { skip: !supported }, async () => {
  await withFetch(async () => ({ ok: false, status: 404, headers: { get: () => null } }), async () => {
    await assert.rejects(download.ensureBinary(), /Could not download go-camo \(the server answered 404\)/)
  })

  assert.strictEqual(fs.existsSync(installed), false)
})

test('refuses an archive that is larger than expected', { skip: !supported }, async () => {
  await withFetch(async () => ({ ok: true, headers: { get: () => String(65 * 1024 * 1024) } }), async () => {
    await assert.rejects(download.ensureBinary(), /larger than expected/)
  })
})

test('uses a copy that is already installed without downloading', { skip: !supported }, async () => {
  const file = path.join(installed, process.platform === 'win32' ? 'go-camo.exe' : 'go-camo')

  fs.mkdirSync(installed, { recursive: true })
  fs.writeFileSync(file, exe)

  await withFetch(async () => { throw new Error('fetch should not be called') }, async () => {
    assert.deepStrictEqual(await download.ensureBinary(), { path: file, version: download.VERSION, downloaded: false })
  })
})
