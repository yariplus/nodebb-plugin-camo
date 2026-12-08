const crypto = require('crypto')

let camoUrl = null
let regex = null

// Builds a go-camo url signer: <host>/<hmac-sha1 of url, hex>/<url, hex>
// https://github.com/cactus/go-camo#how-it-works
const signer = ({ host, key }) => {
  const base = host.endsWith('/') ? host : host + '/'

  return url => {
    const digest = crypto.createHmac('sha1', key).update(url).digest('hex')
    return `${base}${digest}/${Buffer.from(url, 'utf8').toString('hex')}`
  }
}

// Rewriting is disabled (content passes through untouched) until both a host
// and a key are configured, otherwise images would point at a broken URL.
const setCamoUrl = data => {
  regex = data.regex
  camoUrl = (data.host && data.key) ? signer(data) : null
}

const rewrite = content => {
  if (!camoUrl || !regex || typeof content !== 'string' || !content) return content
  return content.replace(regex, (match, url) => match.replace(url, camoUrl(url)))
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
exports.parseRaw       = parseRaw
exports.parsePost      = parsePost
exports.parseSignature = parseSignature
exports.parseAboutMe   = parseAboutMe
