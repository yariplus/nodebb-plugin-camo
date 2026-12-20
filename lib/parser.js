
const crypto = require('crypto')

// The current url signer, or null while rewriting is off.
let signer = null

// Builds a go-camo url signer: <host>/<hmac-sha1 of url, hex>/<url, hex>
// https://github.com/cactus/go-camo#how-it-works
const createSigner = ({ host, key }) => {
  const base = host.endsWith('/') ? host : host + '/'

  return url => {
    const digest = crypto.createHmac('sha1', key).update(url).digest('hex')
    return `${base}${digest}/${Buffer.from(url, 'utf8').toString('hex')}`
  }
}

const hostOf = url => {
  try {
    return new URL(url).host.toLowerCase()
  } catch (err) {
    return ''
  }
}

// Configures rewriting.
//   host:      public address of the go-camo server.
//   key:       HMAC key shared with go-camo.
//   https:     also proxy https images, not only http ones.
//   skipHosts: hosts whose images are left alone, such as the forum's own.
// Rewriting is disabled (content passes through untouched) until both a host
// and a key are configured, otherwise images would point at a broken URL.
const setCamoUrl = ({ host, key, https = false, skipHosts = [] }) => {
  if (!host || !key) {
    signer = null
    return
  }

  const sign = createSigner({ host, key })
  // Never wrap an image that already points at the camo server.
  const skip = new Set([hostOf(host), ...skipHosts.map(h => String(h).toLowerCase())].filter(Boolean))

  signer = url => {
    let parsed
    try {
      parsed = new URL(url)
    } catch (err) {
      return null
    }
    if (parsed.protocol !== 'http:' && !(https && parsed.protocol === 'https:')) return null
    if (skip.has(parsed.host.toLowerCase())) return null
    return sign(url)
  }
}

// Attribute values in rendered HTML are entity-encoded (`&` is `&amp;`), and
// go-camo must be given the url the browser would request.
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

const decodeEntities = text => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (entity, dec, hex, name) => {
  if (dec || hex) {
    const code = parseInt(dec || hex, dec ? 10 : 16)
    return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : entity
  }
  const char = NAMED_ENTITIES[name.toLowerCase()]
  return char === undefined ? entity : char
})

const signValue = value => {
  const signed = signer(decodeEntities(value.trim()))
  return signed || value
}

// A srcset is a comma separated list of "url [descriptor]" candidates.
const signSrcset = value => value
  .split(/,(?=\s)/)
  .map(candidate => candidate.replace(/^(\s*)(\S+)/, (match, space, url) => space + signValue(url)))
  .join(',')

// A whole <img> tag. Quoted attribute values may contain `>`.
const IMG_TAG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
// The src and srcset attributes of a tag (not data-src and the like).
const IMG_ATTR = /(\s(src|srcset)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi

const rewriteTag = tag => tag.replace(IMG_ATTR, (match, prefix, name, double, single) => {
  const quote = double !== undefined ? '"' : "'"
  const value = double !== undefined ? double : single
  const rewritten = name.toLowerCase() === 'srcset' ? signSrcset(value) : signValue(value)
  return `${prefix}${quote}${rewritten}${quote}`
})

const rewrite = content => {
  if (!signer || typeof content !== 'string' || !content) return content
  return content.replace(IMG_TAG, rewriteTag)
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
