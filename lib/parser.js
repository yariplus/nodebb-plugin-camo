
const crypto = require('crypto')

// Rewrites the images in parsed content so they load through go-camo.
//
// NodeBB sanitizes posts, signatures, about me text and the other parse.raw
// content (core hooks at the default priority) before these hooks run, so the
// HTML seen here is well formed: tags are closed, attribute values are quoted
// and `&`, `<`, `>` and `"` are entity-encoded. Attributes are still read one
// after another, as a browser does, so that quotes inside one attribute value
// cannot hide the next attribute from the rewriting.

// The current url signer, or null while rewriting is off.
let signer = null

// Builds a go-camo url signer: <host>/<hmac-sha1 of url, hex>/<url, hex>
// https://github.com/cactus/go-camo#how-it-works
const createSigner = ({ base, key }) => url => {
  const digest = crypto.createHmac('sha1', key).update(url).digest('hex')
  return `${base}${digest}/${Buffer.from(url, 'utf8').toString('hex')}`
}

const hostOf = url => {
  try {
    return new URL(url).host.toLowerCase()
  } catch (err) {
    return ''
  }
}

// The go-camo address as `scheme://host[:port]/path/`, or '' if it is not an
// http(s) url.
const cleanHost = host => {
  let parsed
  try {
    parsed = new URL(String(host).trim())
  } catch (err) {
    return ''
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
  const path = parsed.pathname.endsWith('/') ? parsed.pathname : parsed.pathname + '/'
  return `${parsed.origin}${path}`
}

// Configures rewriting.
//   host:      public address of the go-camo server.
//   key:       HMAC key shared with go-camo.
//   https:     also proxy https images, not only http ones.
//   skipHosts: hosts whose images are left alone, such as the forum's own.
//   baseUrl:   the forum's address. Relative urls are resolved against it the
//              way the browser would, so that `//host/a.png` and the like are
//              recognised as external images.
// Rewriting is disabled (content passes through untouched) until both a valid
// host and a key are configured, otherwise images would point at a broken URL.
// Returns whether rewriting is on.
const setCamoUrl = ({ host, key, https = false, skipHosts = [], baseUrl = '' }) => {
  const base = host && cleanHost(host)
  if (!base || !key) {
    signer = null
    return false
  }

  const sign = createSigner({ base, key })
  const forum = hostOf(baseUrl) ? baseUrl : 'https://forum.invalid/'
  // Never wrap an image that already points at the camo server, nor relative ones.
  const skip = new Set([hostOf(base), hostOf(forum), ...skipHosts.map(h => String(h).toLowerCase())].filter(Boolean))

  signer = url => {
    let parsed
    try {
      parsed = new URL(url, forum)
    } catch (err) {
      return null
    }
    if (parsed.protocol !== 'http:' && !(https && parsed.protocol === 'https:')) return null
    if (skip.has(parsed.host.toLowerCase())) return null
    return sign(parsed.href)
  }

  return true
}

// Attribute values in rendered HTML are entity-encoded (`&` is `&amp;`), and
// go-camo must be given the url the browser would request.
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  colon: ':', sol: '/', bsol: '\\', period: '.', comma: ',', semi: ';', quest: '?', num: '#',
  equals: '=', excl: '!', percnt: '%', plus: '+', lowbar: '_', commat: '@', lpar: '(', rpar: ')',
  tab: '\t', newline: '\n',
}

const decodeEntities = text => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));?/gi, (entity, dec, hex, name) => {
  if (dec || hex) {
    const code = parseInt(dec || hex, dec ? 10 : 16)
    return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : entity
  }
  if (!entity.endsWith(';')) return entity
  const char = NAMED_ENTITIES[name.toLowerCase()]
  return char === undefined ? entity : char
})

const escapeAttr = text => text
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

// The signed url, or null when the url is not proxied.
const signUrl = url => signer(url.trim())

// A srcset is a comma separated list of "url [descriptors]" candidates.
// Follows the HTML parsing algorithm: a url is a run of non-whitespace, with
// trailing commas ending the candidate.
const SRCSET_LEAD = /[\s,]*/y
const SRCSET_URL = /\S*/y

const rewriteSrcset = value => {
  let out = ''
  let pos = 0
  let changed = false

  while (pos < value.length) {
    SRCSET_LEAD.lastIndex = pos
    const lead = SRCSET_LEAD.exec(value)[0]
    out += lead
    pos += lead.length
    if (pos >= value.length) break

    SRCSET_URL.lastIndex = pos
    let url = SRCSET_URL.exec(value)[0]
    pos += url.length

    let trailing = ''
    const commas = /,+$/.exec(url)
    if (commas) {
      trailing = commas[0]
      url = url.slice(0, -trailing.length)
    } else {
      // Descriptors, up to a comma outside parentheses.
      let depth = 0
      let end = pos
      for (; end < value.length; end++) {
        const char = value[end]
        if (char === '(') depth++
        else if (char === ')') depth = Math.max(0, depth - 1)
        else if (char === ',' && depth === 0) break
      }
      trailing = value.slice(pos, end)
      pos = end
    }

    const signed = url && signUrl(url)
    if (signed) changed = true
    out += (signed || url) + trailing
  }

  return changed ? out : null
}

// Replaces CSS escapes (`\75` is `u`) with the characters they stand for, so
// that `url(` cannot be spelled in a way the rewriting does not recognise.
const unescapeCss = css => css.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n\r\f0-9a-f]))/gi, (match, hex, char) => {
  if (char !== undefined) return char
  const code = parseInt(hex, 16)
  return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : '\ufffd'
})

// url() and src() arguments, and quoted strings (image-set() takes plain strings).
// Strings stop at a newline, as in CSS, where the rest of the line is then parsed again.
const CSS_URL = /\b(url|src)\(\s*(?:"([^"\n\r\f]*)"|'([^'\n\r\f]*)'|([^)\s'"]*))\s*\)|"([^"\n\r\f]*)"|'([^'\n\r\f]*)'/gi

const rewriteStyle = value => {
  // Comments go too: a quote inside one must not hide a url from the rewriting.
  const css = unescapeCss(value).replace(/\/\*[^]*?(?:\*\/|$)/g, '')
  let changed = css !== value

  const out = css.replace(CSS_URL, (match, fn, d, s, bare, str, sstr) => {
    const url = fn ? (d ?? s ?? bare) : (str ?? sstr)
    const signed = url && signUrl(url)
    if (!signed) return match
    changed = true
    return fn ? `${fn}("${signed}")` : `"${signed}"`
  })

  return changed ? out : null
}

const rewriteUrl = value => signUrl(value)

// Which attributes load images, by tag. `*` applies to every tag.
const IMAGE_ATTRS = {
  img: { src: rewriteUrl, srcset: rewriteSrcset },
  // <source src> is video or audio inside <video>/<audio>; srcset is only used in <picture>.
  source: { srcset: rewriteSrcset },
  video: { poster: rewriteUrl },
  input: { src: rewriteUrl },
  '*': { style: rewriteStyle, background: rewriteUrl },
}

const isSpace = char => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f'

// Reads the start tag at `start` (just after its `<` and name) the way the
// HTML tokenizer does, in one pass. Returns its attributes, each with the
// position of its value, and the position just past the closing `>`, or
// null when the content ends inside the tag (the browser drops such a tag).
const readAttributes = (html, start) => {
  const attrs = []
  let i = start

  for (;;) {
    while (i < html.length && (isSpace(html[i]) || html[i] === '/')) i++
    if (i >= html.length) return null
    if (html[i] === '>') return { attrs, end: i + 1 }

    // The name. Its first character may be `=`; quotes are part of it.
    const nameStart = i
    i++
    while (i < html.length && !isSpace(html[i]) && html[i] !== '/' && html[i] !== '>' && html[i] !== '=') i++
    const name = html.slice(nameStart, i)

    let j = i
    while (j < html.length && isSpace(html[j])) j++
    if (html[j] !== '=') continue // No value.

    j++
    while (j < html.length && isSpace(html[j])) j++
    if (j >= html.length) return null

    const quote = html[j] === '"' || html[j] === "'" ? html[j] : ''
    if (quote) {
      const close = html.indexOf(quote, j + 1)
      if (close === -1) return null
      attrs.push({ name, start: j + 1, end: close, quote })
      i = close + 1
    } else {
      let k = j
      while (k < html.length && !isSpace(html[k]) && html[k] !== '>') k++
      attrs.push({ name, start: j, end: k, quote })
      i = k
    }
  }
}

const TAG_START = /<([a-z][^\s/>]*)|<!--/gi

const rewrite = content => {
  if (!signer || typeof content !== 'string' || !content) return content

  let out = ''
  let copied = 0
  TAG_START.lastIndex = 0

  let match
  while ((match = TAG_START.exec(content))) {
    if (!match[1]) {
      // A comment: nothing in it loads.
      const close = content.indexOf('-->', TAG_START.lastIndex)
      if (close === -1) break
      TAG_START.lastIndex = close + 3
      continue
    }

    const tag = readAttributes(content, TAG_START.lastIndex)
    if (!tag) break
    TAG_START.lastIndex = tag.end

    const rules = { ...IMAGE_ATTRS['*'], ...IMAGE_ATTRS[match[1].toLowerCase()] }
    for (const attr of tag.attrs) {
      const rule = rules[attr.name.toLowerCase()]
      const rewritten = rule && rule(decodeEntities(content.slice(attr.start, attr.end)))
      if (!rewritten) continue

      // Unquoted values are given double quotes.
      const quote = attr.quote || '"'
      out += content.slice(copied, attr.start) + (attr.quote ? '' : quote) + escapeAttr(rewritten) + (attr.quote ? '' : quote)
      copied = attr.end
    }
  }

  return copied ? out + content.slice(copied) : content
}

const parseRaw = async content => rewrite(content)

const parsePost = async data => {
  if (data && data.postData) data.postData.content = rewrite(data.postData.content)
  return data
}

const parseSignature = async data => {
  if (data && data.userData) data.userData.signature = rewrite(data.userData.signature)
  return data
}

const parseAboutMe = async content => rewrite(content)

exports.setCamoUrl     = setCamoUrl
exports.decodeEntities = decodeEntities
exports.parseRaw       = parseRaw
exports.parsePost      = parsePost
exports.parseSignature = parseSignature
exports.parseAboutMe   = parseAboutMe
