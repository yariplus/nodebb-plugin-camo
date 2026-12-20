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

// Images must not be able to load from anywhere but the go-camo host.
const proxied = out => {
  const urls = []
  out.replace(/(?:src|srcset|poster|background|style)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (m, d, q) => {
    const value = parser.decodeEntities(d ?? q)
    value.replace(/(?:https?:)?\/\/[^\s"')]+/g, u => urls.push(u))
  })
  return urls
}

const onlyCamo = (out, { allowNone = false } = {}) => {
  const urls = proxied(out)
  assert.ok(allowNone || urls.length > 0, out)
  for (const u of urls) assert.ok(u.startsWith('https://camo.example.org/'), `${u} in ${out}`)
}

test('reads attributes in order, so quotes in one value cannot hide the next', async () => {
  parser.setCamoUrl(camo)

  const out = await parser.parseRaw(`<img alt="a ' src='" src="${url}" title="'">`)
  assert.ok(out.includes(`src="${signed}"`), out)
  assert.ok(out.startsWith(`<img alt="a ' src='" `), out)
})

test('rewrites unquoted attribute values', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(await parser.parseRaw(`<img src=${url} alt=x>`), `<img src="${signed}" alt=x>`)
})

test('resolves protocol-relative and backslash urls the way the browser does', async () => {
  parser.setCamoUrl({ ...camo, https: true, baseUrl: 'https://forum.example.com/' })

  onlyCamo(await parser.parseRaw('<img src="//example.com/a.png">'))
  onlyCamo(await parser.parseRaw('<img src="\\\\example.com/a.png">'))
  onlyCamo(await parser.parseRaw('<img src="/\\example.com/a.png">'))
  onlyCamo(await parser.parseRaw('<img src="http&colon;//example.com/a.png">'))

  const local = '<img src="/assets/uploads/a.png">'
  assert.strictEqual(await parser.parseRaw(local), local)
})

test('rewrites every srcset candidate, with or without a space after the comma', async () => {
  parser.setCamoUrl(camo)

  const out = await parser.parseRaw(`<img srcset="${url} 1x,http://example.com/b.png 2x,http://example.com/c.png,, http://example.com/d.png 3x">`)
  const candidates = out.match(/srcset="([^"]+)"/)[1].split(',').map(c => c.trim()).filter(Boolean)
  assert.strictEqual(candidates.length, 4, out)
  assert.strictEqual(candidates[0], `${signed} 1x`)
  assert.strictEqual(hexOf(candidates[1].split(' ')[0]), 'http://example.com/b.png')
  assert.ok(candidates[1].endsWith(' 2x'))
  assert.strictEqual(hexOf(candidates[2]), 'http://example.com/c.png')
  onlyCamo(out)
})

test('rewrites <picture> sources and video posters', async () => {
  parser.setCamoUrl(camo)

  onlyCamo(await parser.parseRaw(`<source srcset="${url}">`))
  onlyCamo(await parser.parseRaw(`<video poster="${url}"></video>`))

  // <source src> in <video> or <audio> is not an image.
  const media = `<video><source src="${url}" type="video/mp4"></video>`
  assert.strictEqual(await parser.parseRaw(media), media)
})

test('rewrites images in style attributes, on any tag', async () => {
  parser.setCamoUrl(camo)

  const styles = [
    `background-image:url(${url})`,
    `background:URL( '${url}' )`,
    `background:url(&quot;${url}&quot;)`,
    `background:u\\72l(${url})`,
    `background:\\75 rl(${url})`,
    `background-image:image-set('${url}' 1x)`,
    `font-family:'a/* '; background:url(${url}) /* '`,
    `content:'a&#10;; background:url(${url}); '`,
  ]

  for (const style of styles) {
    const out = await parser.parseRaw(`<p style="${style}">x</p>`)
    assert.ok(!/url\(\s*["']?http:\/\/example/i.test(parser.decodeEntities(out)), out)
    // Either rewritten, or dropped along with a comment.
    onlyCamo(out, { allowNone: true })
  }

  const plain = '<p style="color:red">x</p>'
  assert.strictEqual(await parser.parseRaw(plain), plain)
})

test('escapes the rewritten value', async () => {
  parser.setCamoUrl(camo)

  const out = await parser.parseRaw(`<p style="background:url(${url})" class='x'>x</p>`)
  assert.ok(/^<p style="background:url\(&quot;https:\/\/camo\.example\.org\/[0-9a-f/]+&quot;\)" class='x'>x<\/p>$/.test(out), out)
})

test('turns rewriting off for a go-camo host that is not an http(s) url', async () => {
  const content = `<img src="${url}">`

  assert.strictEqual(parser.setCamoUrl({ ...camo, host: 'javascript:alert(1)//' }), false)
  assert.strictEqual(await parser.parseRaw(content), content)

  assert.strictEqual(parser.setCamoUrl({ ...camo, host: 'https://camo.example.org/"onerror="x' }), true)
  assert.ok(!(await parser.parseRaw(content)).includes('"onerror'))
})
