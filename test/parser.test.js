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

  // go-camo answers 404 to a double slash.
  parser.setCamoUrl({ ...camo, host: 'https://camo.example.org//' })
  assert.strictEqual(await parser.parseRaw(`<img src="${url}">`), `<img src="${signed}">`)
})

test('keeps the url fragment outside the signed part', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(await parser.parseRaw(`<img src="${url}#icon">`), `<img src="${signed}#icon">`)
})

test('leaves posts for other servers alone', async () => {
  parser.setCamoUrl(camo)
  const content = `<img src="${url}">`

  for (const type of ['activitypub.note', 'activitypub.article', 'markdown']) {
    assert.strictEqual((await parser.parsePost({ postData: { content }, type })).postData.content, content, type)
  }
  assert.strictEqual((await parser.parsePost({ postData: { content }, type: 'default' })).postData.content, `<img src="${signed}">`)
})

test('rewrites chat messages from other servers', async () => {
  parser.setCamoUrl(camo)
  const content = `<img src="${url}">`

  const { messages } = await parser.parseMessages({ messages: [
    { mid: 'https://other.example/message/1', content },
    { mid: 12, content }, // NodeBB already ran the parse hooks on this one.
    null,
  ] })

  assert.strictEqual(messages[0].content, `<img src="${signed}">`)
  assert.strictEqual(messages[1].content, content)
  assert.strictEqual(await parser.parseMessages(undefined), undefined)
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
  // Paths on the forum when they're on its pages, but not in an email.
  onlyCamo(await parser.parseRaw('<img srcset="https:example.com/a.png">'))
  onlyCamo(await parser.parseRaw('<img src="ht&Tab;tps:example.com/a.png">'))
  onlyCamo(await parser.parseRaw('<b style="background:url(https:example.com/a.png)">'))

  const local = '<img src="/assets/uploads/a.png">'
  assert.strictEqual(await parser.parseRaw(local), local)

  // Node refuses this host, but Chrome doesn't.
  assert.strictEqual(hexOf((await parser.parseRaw('<img src="//xn--a.example.com/a.png#b">')).split('"')[1]), 'https://xn--a.example.com/a.png')
  onlyCamo(await parser.parseRaw('<img src="https:xn--a.example.com/a.png">'))

  const own = '<img src="https:forum.example.com/assets/uploads/a.png">'
  assert.strictEqual(await parser.parseRaw(own), own)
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

// The go-camo url for `u`, signed with the test key.
const sign = u => `https://camo.example.org/${require('crypto').createHmac('sha1', 'test-key').update(u).digest('hex')}/${Buffer.from(u).toString('hex')}`
const other = 'http://example.com/dog.png'

test('reads CSS escapes once, like the browser', async () => {
  parser.setCamoUrl(camo)

  // `\5c ` is a backslash, so this is not url(): it must stay as written,
  // not be decoded into something the browser would read as url().
  const twice = `<p style="background:u\\5c 72l(${url})">x</p>`
  assert.strictEqual(await parser.parseRaw(twice), twice)

  // An escaped newline continues a string.
  const out = await parser.parseRaw(`<p style="background:image-set('a\\\n' 2x, '${url}' 1x)">x</p>`)
  assert.strictEqual(out, `<p style="background:image-set('a\\\n' 2x, &quot;${signed}&quot; 1x)">x</p>`)

  // An unescaped one ends it, and the rest is read as CSS again.
  assert.strictEqual(
    await parser.parseRaw(`<p style="content:'a\n; background:url(${url})">x</p>`),
    `<p style="content:'a\n; background:url(&quot;${signed}&quot;)">x</p>`
  )

  // A url() that runs to the end takes the rest with it.
  assert.strictEqual(await parser.parseRaw(`<p style="background:url(${url};color:red">x</p>`), `<p style="background:url(&quot;${sign(url + ';color:red')}&quot;)">x</p>`)
})

test('rewrites <style> elements', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(
    await parser.parseRaw(`<style>p { background: url(${url}) } @import "${other}";</style>`),
    `<style>p { background: url("${signed}") } @import "${sign(other)}";</style>`
  )
})

test('splits srcset candidates the way the browser does', async () => {
  parser.setCamoUrl(camo)

  // Parentheses in descriptors don't nest.
  assert.strictEqual(await parser.parseRaw(`<img srcset="/a.png 1x((), ${url} 2x">`), `<img srcset="/a.png 1x((), ${signed} 2x">`)
  // Trailing commas end a candidate, but a comma inside a url doesn't.
  assert.strictEqual(await parser.parseRaw(`<img srcset="${url},, ${other} 2x">`), `<img srcset="${signed},, ${sign(other)} 2x">`)
  assert.strictEqual(await parser.parseRaw(`<img srcset="${url},${other}">`), `<img srcset="${sign(`${url},${other}`)}">`)
})

test('finds tags after comments, end tags and other markup the way the browser does', async () => {
  parser.setCamoUrl(camo)

  const cases = [
    [`<!--><img src="${url}">`, `<!--><img src="${signed}">`],
    [`<!---><img src="${url}">`, `<!---><img src="${signed}">`],
    [`<!-- --!><img src="${url}">`, `<!-- --!><img src="${signed}">`],
    [`<!x <img alt="> <img src="${url}"> ">`, `<!x <img alt="> <img src="${signed}"> ">`],
    [`<?x <img alt="> <img src="${url}"> ">`, `<?x <img alt="> <img src="${signed}"> ">`],
    [`</p a='<img alt="'> <img src="${url}"> ">`, `</p a='<img alt="'> <img src="${signed}"> ">`],
    [`<textarea><img alt="</textarea><img src="${url}">">`, `<textarea><img alt="</textarea><img src="${signed}">">`],
    [`<title><b title="</TITLE ><img src="${url}">">`, `<title><b title="</TITLE ><img src="${signed}">">`],
    [`<iframe><img alt="</iframe><img src="${url}">">`, `<iframe><img alt="</iframe><img src="${signed}">">`],
    [`<image src="${url}">`, `<image src="${signed}">`],
    [`<IMG/SRC="${url}">`, `<IMG/SRC="${signed}">`],
  ]
  for (const [content, expected] of cases) assert.strictEqual(await parser.parseRaw(content), expected)

  // Text inside comments and raw text elements doesn't load anything.
  for (const content of [`<!-- <img src="${url}"> -->`, `<textarea><img src="${url}"></textarea>`, `<!DOCTYPE html "<img src=${url}>">`]) {
    assert.strictEqual(await parser.parseRaw(content), content)
  }
})

test('turns markup it cannot follow into text', async () => {
  parser.setCamoUrl(camo)

  // Left open at the end, these would swallow the page after them.
  assert.strictEqual(await parser.parseRaw(`<p>a</p><img src=${url} alt="`), `<p>a</p>&lt;img src=${url} alt="`)
  assert.strictEqual(await parser.parseRaw(`<img src=${url}`), `&lt;img src=${url}`)
  assert.strictEqual(await parser.parseRaw(`<!-- <img src="${url}">`), `&lt;!-- &lt;img src="${url}">`)
  assert.strictEqual(await parser.parseRaw(`<textarea><img src="${url}">`), `&lt;textarea>&lt;img src="${url}">`)

  // Elements that change how the rest is read, or where relative urls point.
  for (const tag of ['svg', 'math', 'script', 'noscript', 'select', 'base', 'plaintext']) {
    assert.strictEqual(await parser.parseRaw(`<${tag} x="y"><img src="${url}">`), `&lt;${tag} x="y"><img src="${signed}">`)
  }
})

test('rewrites body and table backgrounds, links and srcdoc', async () => {
  parser.setCamoUrl(camo)

  assert.strictEqual(await parser.parseRaw(`<body background=${url}>`), `<body background="${signed}">`)
  assert.strictEqual(await parser.parseRaw(`<link rel="preconnect" href="${url}">`), `<link rel="preconnect" href="${signed}">`)
  assert.strictEqual(await parser.parseRaw(`<input type="image" src="${url}">`), `<input type="image" src="${signed}">`)
  assert.strictEqual(
    await parser.parseRaw(`<iframe srcdoc="<img src=&quot;${url}&quot;>"></iframe>`),
    `<iframe srcdoc="&lt;img src=&quot;${signed}&quot;&gt;"></iframe>`
  )
})

test('writes back the value it read, so the browser cannot decode it differently', async () => {
  parser.setCamoUrl(camo)

  // Unknown references stay text, in the attribute too.
  assert.strictEqual(await parser.parseRaw('<img src="/a.png?x&unknown;">'), '<img src="/a.png?x&amp;unknown;">')
  // Already escaped values are left as they are.
  const escaped = '<img src="/a.png?a=1&amp;b=&quot;2&quot;" alt="&lt;3">'
  assert.strictEqual(await parser.parseRaw(escaped), escaped)
  // Numeric references in 0x80-0x9F are windows-1252, as in browsers.
  assert.strictEqual(parser.decodeEntities('&#x80;&#0;&#xD800;&amp=&amp/'), '\u20ac\ufffd\ufffd&amp=&/')
})

test('ignores attribute names that exist on every object', async () => {
  parser.setCamoUrl(camo)

  const out = await parser.parseRaw(`<img __proto__="x" constructor="y" src="${url}">`)
  assert.strictEqual(out, `<img __proto__="x" constructor="y" src="${signed}">`)
})

test('takes linear time on long content', async () => {
  parser.setCamoUrl(camo)

  const started = Date.now()
  await parser.parseRaw(`<img srcset="x${','.repeat(200000)}x">`)
  await parser.parseRaw(`<p style="background:url(${' '.repeat(200000)}x">x</p>`)
  await parser.parseRaw('<a '.repeat(100000))
  await parser.parseRaw(`${'<svg x=">"'.repeat(30000)}>`)
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started}ms`)
})
