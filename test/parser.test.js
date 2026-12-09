'use strict'

const assert = require('node:assert')
const { test } = require('node:test')

require('./helpers')

const parser = require('../lib/parser')

const allImages = /<img[^>]+src=["'](http[^"']+)["'][^>]*>/gi
const url = 'http://example.com/cat.png'

// HMAC-SHA1 of `url` keyed with "test-key", then the url itself, both in hex.
const signed = 'https://camo.example.org/bae0c004b7fd34116a3f2b4578465f6e18f4da15/687474703a2f2f6578616d706c652e636f6d2f6361742e706e67'

test('signs image urls in the go-camo format', async () => {
  parser.setCamoUrl({ host: 'https://camo.example.org', key: 'test-key', regex: allImages })

  assert.strictEqual(await parser.parseRaw(`<p><img src="${url}" alt="cat"></p>`), `<p><img src="${signed}" alt="cat"></p>`)
})

test('accepts a host with a trailing slash', async () => {
  parser.setCamoUrl({ host: 'https://camo.example.org/', key: 'test-key', regex: allImages })

  assert.strictEqual(await parser.parseRaw(`<img src="${url}">`), `<img src="${signed}">`)
})

test('rewrites posts, signatures and about me text', async () => {
  parser.setCamoUrl({ host: 'https://camo.example.org', key: 'test-key', regex: allImages })

  const post = await parser.parsePost({ postData: { content: `<img src="${url}">` } })
  const signature = await parser.parseSignature({ userData: { signature: `<img src="${url}">` } })

  assert.strictEqual(post.postData.content, `<img src="${signed}">`)
  assert.strictEqual(signature.userData.signature, `<img src="${signed}">`)
  assert.strictEqual(await parser.parseAboutMe(`<img src="${url}">`), `<img src="${signed}">`)
})

test('leaves text, links and relative images alone', async () => {
  parser.setCamoUrl({ host: 'https://camo.example.org', key: 'test-key', regex: allImages })

  const content = `<p>${url} <a href="${url}">link</a> <img src="/assets/logo.png"></p>`

  assert.strictEqual(await parser.parseRaw(content), content)
})

test('does not rewrite until both a host and a key are set', async () => {
  const content = `<img src="${url}">`

  parser.setCamoUrl({ host: 'https://camo.example.org', key: '', regex: allImages })
  assert.strictEqual(await parser.parseRaw(content), content)

  parser.setCamoUrl({ host: '', key: 'test-key', regex: allImages })
  assert.strictEqual(await parser.parseRaw(content), content)
})

test('passes empty and missing content through', async () => {
  parser.setCamoUrl({ host: 'https://camo.example.org', key: 'test-key', regex: allImages })

  assert.strictEqual(await parser.parseRaw(''), '')
  assert.strictEqual(await parser.parseRaw(undefined), undefined)
  assert.deepStrictEqual(await parser.parsePost({}), {})
})
