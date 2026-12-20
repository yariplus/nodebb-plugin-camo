'use strict'

const assert = require('node:assert')
const { test } = require('node:test')

require('./helpers')

const parser = require('../lib/parser')

const camo = { host: 'https://camo.example.org', key: 'test-key' }
const url = 'http://example.com/cat.png'

// HMAC-SHA1 of `url` keyed with "test-key", then the url itself, both in hex.
const signed = 'https://camo.example.org/bae0c004b7fd34116a3f2b4578465f6e18f4da15/687474703a2f2f6578616d706c652e636f6d2f6361742e706e67'

const hexOf = camoUrl => Buffer.from(camoUrl.split('/').pop(), 'hex').toString()

test('signs image urls in the go-camo format', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(await parser.parseRaw(`<p><img src="${url}" alt="cat"></p>`), `<p><img src="${signed}" alt="cat"></p>`)
})

test('accepts a host with a trailing slash', async () => {
  parser.setCamoUrl({ ...camo, host: 'https://camo.example.org/' })

  assert.strictEqual(await parser.parseRaw(`<img src="${url}">`), `<img src="${signed}">`)
})

test('rewrites posts, signatures and about me text', async () => {
  parser.setCamoUrl(camo)

  const post = await parser.parsePost({ postData: { content: `<img src="${url}">` } })
  const signature = await parser.parseSignature({ userData: { signature: `<img src="${url}">` } })

  assert.strictEqual(post.postData.content, `<img src="${signed}">`)
  assert.strictEqual(signature.userData.signature, `<img src="${signed}">`)
  assert.strictEqual(await parser.parseAboutMe(`<img src="${url}">`), `<img src="${signed}">`)
})

test('leaves text, links and relative images alone', async () => {
  parser.setCamoUrl(camo)

  const content = `<p>${url} <a href="${url}">link</a> <img src="/assets/logo.png"> &lt;img src="${url}"&gt;</p>`

  assert.strictEqual(await parser.parseRaw(content), content)
})

test('does not rewrite until both a host and a key are set', async () => {
  const content = `<img src="${url}">`

  parser.setCamoUrl({ ...camo, key: '' })
  assert.strictEqual(await parser.parseRaw(content), content)

  parser.setCamoUrl({ ...camo, host: '' })
  assert.strictEqual(await parser.parseRaw(content), content)
})

test('passes empty and missing content through', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(await parser.parseRaw(''), '')
  assert.strictEqual(await parser.parseRaw(undefined), undefined)
  assert.deepStrictEqual(await parser.parsePost({}), {})
})

test('signs the decoded url, not the HTML-escaped one', async () => {
  parser.setCamoUrl(camo)

  const out = await parser.parseRaw('<img src="http://img.example.com/a.png?w=1&amp;h=2&#38;x=&#x33;">')
  const src = out.match(/src="([^"]+)"/)[1]

  assert.strictEqual(hexOf(src), 'http://img.example.com/a.png?w=1&h=2&x=3')
})

test('rewrites src even when the same url is in the alt text', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(
    await parser.parseRaw(`<img alt="${url}" src="${url}" title='${url}'>`),
    `<img alt="${url}" src="${signed}" title='${url}'>`
  )
})

test('handles > inside attributes and single quotes', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(await parser.parseRaw(`<img alt="1 > 0" src='${url}'>`), `<img alt="1 > 0" src='${signed}'>`)
})

test('leaves data-src alone and rewrites every srcset candidate', async () => {
  parser.setCamoUrl(camo)

  const out = await parser.parseRaw(`<img data-src="${url}" srcset="${url} 1x, http://example.com/cat@2x.png 2x" src="${url}">`)

  assert.ok(out.includes(`data-src="${url}"`))
  assert.ok(out.includes(`src="${signed}"`))
  const srcset = out.match(/srcset="([^"]+)"/)[1].split(', ')
  assert.strictEqual(srcset[0], `${signed} 1x`)
  assert.ok(srcset[1].endsWith(' 2x'))
  assert.strictEqual(hexOf(srcset[1].split(' ')[0]), 'http://example.com/cat@2x.png')
})

test('only proxies https images when asked to', async () => {
  const content = '<img src="https://example.com/cat.png">'

  parser.setCamoUrl(camo)
  assert.strictEqual(await parser.parseRaw(content), content)

  parser.setCamoUrl({ ...camo, https: true })
  assert.match(await parser.parseRaw(content), /src="https:\/\/camo\.example\.org\//)
})

test('never wraps camo urls again, nor images from skipped hosts', async () => {
  parser.setCamoUrl({ ...camo, https: true, skipHosts: ['forum.example.com'] })

  const content = `<img src="${signed}"><img src="https://forum.example.com/assets/uploads/a.png"><img src="https://FORUM.example.com/b.png">`

  assert.strictEqual(await parser.parseRaw(content), content)
})

test('leaves invalid urls alone', async () => {
  parser.setCamoUrl(camo)

  const content = '<img src="http://">'
  assert.strictEqual(await parser.parseRaw(content), content)
})
