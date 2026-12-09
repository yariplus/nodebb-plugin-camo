'use strict'

// The plugin loads NodeBB's own modules through require.main.require. The
// tests run without NodeBB, so the two modules the tested files need are
// replaced with small stand-ins.

const fs = require('fs')
const os = require('os')
const path = require('path')

const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodebb-plugin-camo-'))
const original = require.main.require.bind(require.main)

require.main.require = name => {
  if (name === 'nconf') return { get: key => (key === 'base_dir' ? baseDir : undefined) }
  if (name === 'winston') return { info () {}, warn () {} }
  return original(name)
}

process.on('exit', () => fs.rmSync(baseDir, { recursive: true, force: true }))

exports.baseDir = baseDir
