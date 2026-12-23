const crypto = require('crypto')

// Rewrites the images in parsed content so they load through go-camo.
//
// NodeBB's sanitizer runs before these hooks, but other plugins can change
// content after it, and a browser may read odd markup differently from us.
// So the content is read the way a browser's HTML and CSS tokenizers read
// it, every value we look at is written back exactly as we understood it,
// and markup we can't follow reliably (inline SVG/MathML, <script>,
// <noscript>, <select>, <base>, or anything left unclosed at the end) is
// turned into plain text rather than guessed at.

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
  // A typo such as `http//camo.example.com`, saved with https:// in front.
  if (/^https?\W*$/.test(parsed.hostname)) return ''
  // One slash at the end: go-camo answers 404 when there are more.
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/`
}

// An optional scheme, slashes either way, then the host and the rest.
const ABSOLUTE_URL = /^(https?:)?([/\\]*)([^/\\?#].*)$/is

// Configures rewriting.
//   host:      public address of the go-camo server.
//   key:       HMAC key shared with go-camo.
//   https:     also proxy https images, not only http ones.
//   skipHosts: hosts whose images are left alone, such as the forum's own.
//   baseUrl:   the forum's address, used to resolve relative urls so things
//              like `//host/a.png` are caught as external images.
// Without a valid host and a key, rewriting stays off and content is left
// as is (otherwise every image would point at a broken url).
// Returns true if rewriting is on.
const setCamoUrl = ({ host, key, https = false, skipHosts = [], baseUrl = '' }) => {
  const base = host && cleanHost(host)
  if (!base || !key) {
    signer = null
    return false
  }

  const sign = createSigner({ base, key })
  const forum = hostOf(baseUrl) ? baseUrl : 'https://forum.invalid/'
  const forumProtocol = new URL(forum).protocol
  // Don't wrap images that already point at camo, or the forum's own.
  const skip = new Set([hostOf(base), hostOf(forum), ...skipHosts.map(h => String(h).toLowerCase())].filter(Boolean))

  signer = url => {
    // `http://host/a.png`, `//host/a.png`, and what browsers make of forms such
    // as `https:\\host/a.png`. `https:host/a.png` is a path on an https page, but
    // another site in an email. Anything else isn't on another http(s) site.
    const match = ABSOLUTE_URL.exec(url.replace(/^[\0-\x20]+|[\t\n\r]/g, ''))
    if (!match || (!match[1] && match[2].length < 2)) return null

    const protocol = (match[1] || forumProtocol).toLowerCase()
    if (protocol === 'https:' && !https) return null

    const absolute = `${protocol}//${match[3]}`
    let parsed
    try {
      parsed = new URL(absolute)
    } catch (err) {
      // Browsers load from some hosts that Node refuses (`xn--a.example.com`).
      return sign(absolute.replace(/#.*/s, ''))
    }
    if (skip.has(parsed.host.toLowerCase())) return null
    // The browser needs the fragment (it can pick an icon from an SVG file),
    // and the image's server never sees it.
    const { hash } = parsed
    parsed.hash = ''
    return sign(parsed.href) + hash
  }

  return true
}

// The signed url, or null when the url is not proxied.
const signUrl = url => signer(url)

// ---------------------------------------------------------------------------
// Character references
//
// Attribute values are entity-encoded (`&` is `&amp;`), and go-camo must be
// given the url the browser would request. This covers the references that
// matter for urls and CSS. Anything else is left as text, and since every
// value we look at is written back escaped, the browser then sees that text
// too rather than decoding it into something we didn't check.

const NAMED_ENTITIES = {
  amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'",
  nbsp: '\u00a0', NonBreakingSpace: '\u00a0', Tab: '\t', NewLine: '\n',
  colon: ':', sol: '/', bsol: '\\', period: '.', comma: ',', semi: ';', quest: '?', num: '#',
  equals: '=', excl: '!', percnt: '%', plus: '+', lowbar: '_', UnderBar: '_', commat: '@',
  lpar: '(', rpar: ')', lsqb: '[', lbrack: '[', rsqb: ']', rbrack: ']', lcub: '{', lbrace: '{',
  rcub: '}', rbrace: '}', verbar: '|', vert: '|', VerticalLine: '|', ast: '*', midast: '*',
  dollar: '$', grave: '`', DiacriticalGrave: '`', Hat: '^',
}

// References browsers also accept without the `;`. In attributes only when
// the next character is not `=` (or a letter or digit, which the name would
// have swallowed).
const LEGACY_ENTITIES = new Set(['amp', 'AMP', 'lt', 'LT', 'gt', 'GT', 'quot', 'QUOT', 'nbsp'])

// Numeric references to 0x80-0x9F mean the windows-1252 characters.
const C1_REPLACEMENTS = {
  0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160, 0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02DC,
  0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153, 0x9E: 0x017E, 0x9F: 0x0178,
}

const isSurrogate = code => code >= 0xD800 && code <= 0xDFFF

const numericChar = code => {
  if (!(code > 0) || code > 0x10FFFF || isSurrogate(code)) return '\ufffd'
  return String.fromCodePoint(C1_REPLACEMENTS[code] || code)
}

const ENTITY = /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g

const decodeEntities = text => text.replace(ENTITY, (entity, hex, dec, name, semi, offset) => {
  if (hex !== undefined) return numericChar(parseInt(hex, 16))
  if (dec !== undefined) return numericChar(parseInt(dec, 10))
  if (semi && Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name]
  if (!semi && LEGACY_ENTITIES.has(name) && text[offset + entity.length] !== '=') return NAMED_ENTITIES[name]
  return entity
})

// Escapes a value for an attribute quoted with `quote`.
const escapeAttr = (text, quote) => text
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(quote === "'" ? /'/g : /"/g, quote === "'" ? '&#39;' : '&quot;')

// HTML whitespace (a CR is read as a newline).
const isSpace = char => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f'

const isAsciiAlpha = char => char !== undefined && /^[A-Za-z]$/.test(char)

const lowerAscii = text => text.replace(/[A-Z]+/g, upper => upper.toLowerCase())

// ---------------------------------------------------------------------------
// srcset, parsed the way the HTML spec does it
// https://html.spec.whatwg.org/multipage/images.html#parse-a-srcset-attribute

const rewriteSrcset = value => {
  let out = ''
  let pos = 0
  let changed = false

  while (pos < value.length) {
    // Whitespace and commas between candidates.
    let start = pos
    while (pos < value.length && (isSpace(value[pos]) || value[pos] === ',')) pos++
    out += value.slice(start, pos)
    if (pos >= value.length) break

    // The url runs up to whitespace.
    start = pos
    while (pos < value.length && !isSpace(value[pos])) pos++
    let url = value.slice(start, pos)

    let rest
    let urlEnd = url.length
    while (urlEnd > 0 && url[urlEnd - 1] === ',') urlEnd--
    if (urlEnd < url.length) {
      // Trailing commas end the candidate.
      rest = url.slice(urlEnd)
      url = url.slice(0, urlEnd)
    } else {
      // Descriptors, up to and including a comma outside parentheses.
      // Parentheses don't nest: the first `)` closes them.
      start = pos
      let inParens = false
      while (pos < value.length) {
        const char = value[pos++]
        if (inParens) {
          if (char === ')') inParens = false
        } else if (char === '(') {
          inParens = true
        } else if (char === ',') {
          break
        }
      }
      rest = value.slice(start, pos)
    }

    const signed = url && signUrl(url)
    if (signed) changed = true
    out += (signed || url) + rest
  }

  return changed ? out : null
}

// ---------------------------------------------------------------------------
// CSS, tokenized the way the CSS Syntax spec does it
// https://www.w3.org/TR/css-syntax-3/#tokenization
//
// Only url() tokens and strings can name an image (strings cover url("..."),
// src("...") and image-set("...")), but everything else is tokenized too so
// we know where those start and end, including escapes like `u\72l(`.

const isCssSpace = char => char === ' ' || char === '\t' || char === '\n'
const isDigit = char => char !== undefined && char >= '0' && char <= '9'
const isHex = char => char !== undefined && /^[0-9a-fA-F]$/.test(char)
const isNameStart = char => char !== undefined && (/^[A-Za-z_]$/.test(char) || char.charCodeAt(0) >= 0x80)
const isNameChar = char => isNameStart(char) || isDigit(char) || char === '-'
// eslint-disable-next-line no-control-regex
const isNonPrintable = char => char !== undefined && /^[\x00-\x08\x0B\x0E-\x1F\x7F]$/.test(char)
const isValidEscape = (first, second) => first === '\\' && second !== '\n'

const startsIdent = (a, b, c) => {
  if (a === '-') return isNameStart(b) || b === '-' || isValidEscape(b, c)
  if (a === '\\') return isValidEscape(a, b)
  return isNameStart(a)
}

const startsNumber = (a, b, c) => {
  if (a === '+' || a === '-') return isDigit(b) || (b === '.' && isDigit(c))
  if (a === '.') return isDigit(b)
  return isDigit(a)
}

// Calls `found(type, start, end, value)` for every url and string token.
const tokenizeCss = (css, found) => {
  const length = css.length

  // `i` is just after the backslash. Returns [character, next index].
  const consumeEscape = i => {
    if (i >= length) return ['\ufffd', i]
    if (isHex(css[i])) {
      let j = i
      while (j < length && j - i < 6 && isHex(css[j])) j++
      const code = parseInt(css.slice(i, j), 16)
      if (isCssSpace(css[j])) j++
      return [code === 0 || code > 0x10FFFF || isSurrogate(code) ? '\ufffd' : String.fromCodePoint(code), j]
    }
    const char = String.fromCodePoint(css.codePointAt(i))
    return [char, i + char.length]
  }

  const consumeName = i => {
    let name = ''
    for (;;) {
      if (isNameChar(css[i])) {
        name += css[i++]
      } else if (isValidEscape(css[i], css[i + 1])) {
        const [char, next] = consumeEscape(i + 1)
        name += char
        i = next
      } else {
        return [name, i]
      }
    }
  }

  const consumeNumber = i => {
    if (css[i] === '+' || css[i] === '-') i++
    while (isDigit(css[i])) i++
    if (css[i] === '.' && isDigit(css[i + 1])) {
      i += 2
      while (isDigit(css[i])) i++
    }
    if ((css[i] === 'e' || css[i] === 'E') && (isDigit(css[i + 1]) || ((css[i + 1] === '+' || css[i + 1] === '-') && isDigit(css[i + 2])))) {
      i += 2
      while (isDigit(css[i])) i++
    }
    if (startsIdent(css[i], css[i + 1], css[i + 2])) return consumeName(i)[1]
    if (css[i] === '%') return i + 1
    return i
  }

  const consumeString = (start, quote) => {
    let value = ''
    let i = start + 1
    while (i < length) {
      const char = css[i]
      if (char === quote) {
        found('string', start, i + 1, value)
        return i + 1
      }
      if (char === '\n') return i // A bad string, which loads nothing.
      if (char === '\\') {
        if (i + 1 >= length) {
          i++
        } else if (css[i + 1] === '\n') {
          i += 2 // An escaped newline continues the string.
        } else {
          const [escaped, next] = consumeEscape(i + 1)
          value += escaped
          i = next
        }
        continue
      }
      value += char
      i++
    }
    found('string', start, length, value)
    return length
  }

  // The rest of a broken url(), which loads nothing.
  const consumeBadUrl = i => {
    while (i < length) {
      if (css[i] === ')') return i + 1
      if (isValidEscape(css[i], css[i + 1])) {
        i = consumeEscape(i + 1)[1]
      } else {
        i++
      }
    }
    return length
  }

  // `i` is just after `url(`.
  const consumeUrl = (start, i) => {
    let value = ''
    while (isCssSpace(css[i])) i++
    for (;;) {
      if (i >= length) {
        found('url', start, length, value)
        return length
      }
      const char = css[i]
      if (char === ')') {
        found('url', start, i + 1, value)
        return i + 1
      }
      if (isCssSpace(char)) {
        while (isCssSpace(css[i])) i++
        if (i < length && css[i] !== ')') return consumeBadUrl(i)
        continue
      }
      if (char === '"' || char === "'" || char === '(' || isNonPrintable(char)) return consumeBadUrl(i)
      if (char === '\\') {
        if (!isValidEscape(char, css[i + 1])) return consumeBadUrl(i)
        const [escaped, next] = consumeEscape(i + 1)
        value += escaped
        i = next
        continue
      }
      value += char
      i++
    }
  }

  const consumeIdentLike = start => {
    const [name, after] = consumeName(start)
    let i = after
    if (css[i] !== '(') return i
    i++
    if (lowerAscii(name) !== 'url') return i // Some other function.

    // url( followed by a quote is a function taking a string, which the
    // main loop picks up. Otherwise it's a url token.
    while (isCssSpace(css[i]) && isCssSpace(css[i + 1])) i++
    const next = isCssSpace(css[i]) ? css[i + 1] : css[i]
    if (next === '"' || next === "'") return i
    return consumeUrl(start, i)
  }

  let i = 0
  while (i < length) {
    const char = css[i]
    const next = css[i + 1]

    if (char === '/' && next === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end === -1 ? length : end + 2
    } else if (char === '"' || char === "'") {
      i = consumeString(i, char)
    } else if (char === '#') {
      i = isNameChar(next) || isValidEscape(next, css[i + 2]) ? consumeName(i + 1)[1] : i + 1
    } else if (char === '+' || char === '.') {
      i = startsNumber(char, next, css[i + 2]) ? consumeNumber(i) : i + 1
    } else if (char === '-') {
      if (startsNumber(char, next, css[i + 2])) {
        i = consumeNumber(i)
      } else if (next === '-' && css[i + 2] === '>') {
        i += 3
      } else if (startsIdent(char, next, css[i + 2])) {
        i = consumeIdentLike(i)
      } else {
        i++
      }
    } else if (char === '<') {
      i += css.startsWith('!--', i + 1) ? 4 : 1
    } else if (char === '@') {
      i = startsIdent(next, css[i + 2], css[i + 3]) ? consumeName(i + 1)[1] : i + 1
    } else if (char === '\\') {
      i = isValidEscape(char, next) ? consumeIdentLike(i) : i + 1
    } else if (isDigit(char)) {
      i = consumeNumber(i)
    } else if (isNameStart(char)) {
      i = consumeIdentLike(i)
    } else {
      i++
    }
  }
}

const cssString = text => `"${text.replace(/[\\"\n]/g, char => (char === '\n' ? '\\a ' : `\\${char}`))}"`

const rewriteCss = value => {
  // Browsers read CR, CRLF and FF as a newline, and NUL as U+FFFD.
  const css = value.replace(/\r\n?|\f/g, '\n').replace(/\0/g, '\ufffd')

  let out = ''
  let copied = 0
  tokenizeCss(css, (type, start, end, url) => {
    const signed = signUrl(url)
    if (!signed) return
    out += css.slice(copied, start) + (type === 'url' ? `url(${cssString(signed)})` : cssString(signed))
    copied = end
  })

  if (!copied && css === value) return null
  return out + css.slice(copied)
}

// ---------------------------------------------------------------------------
// HTML

const rewriteUrl = value => signUrl(value)

// An iframe's srcdoc is a whole document of its own.
const MAX_DEPTH = 2
const rewriteSrcdoc = (value, depth) => (depth < MAX_DEPTH ? rewriteHtml(value, depth + 1) : '')

// Which attributes load images, by tag. `*` applies to every tag.
const IMAGE_ATTRS = {
  img: { src: rewriteUrl, srcset: rewriteSrcset },
  // <source src> is video or audio inside <video>/<audio>; srcset is only used in <picture>.
  source: { srcset: rewriteSrcset },
  video: { poster: rewriteUrl },
  input: { src: rewriteUrl },
  // A stylesheet, preload or preconnect would reach the other server.
  link: { href: rewriteUrl, imagesrcset: rewriteSrcset },
  iframe: { srcdoc: rewriteSrcdoc },
  '*': { style: rewriteCss, background: rewriteUrl },
}
// Browsers turn <image> into <img>.
IMAGE_ATTRS.image = IMAGE_ATTRS.img

// Maps, so names like `constructor` or `__proto__` find nothing.
const RULES = new Map(Object.entries(IMAGE_ATTRS).map(([tag, rules]) => [
  tag, new Map(Object.entries({ ...IMAGE_ATTRS['*'], ...rules })),
]))
const rulesFor = tag => RULES.get(tag) || RULES.get('*')

// Elements whose contents are text up to their end tag. For <style> that
// text is CSS.
const RAW_TEXT = new Set(['title', 'textarea', 'style', 'xmp', 'iframe', 'noembed', 'noframes'])

// Elements that change how the rest is read in ways we don't follow
// (foreign content, scripts, scripting-dependent or select-specific
// parsing) or change where relative urls point. Their tags are turned into
// text. NodeBB's sanitizer removes all of these anyway.
const UNSUPPORTED = new Set(['svg', 'math', 'script', 'noscript', 'select', 'base', 'plaintext', 'frameset'])

// Reads a start or end tag's attributes, starting just after the tag name,
// the same way a browser's tokenizer does. Returns the attributes (with
// where each value sits) and the index after the closing `>`, or null if the
// html ends first.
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

const nameEnd = (html, start) => {
  let i = start
  while (i < html.length && !isSpace(html[i]) && html[i] !== '/' && html[i] !== '>') i++
  return i
}

// `start` is just after `<` or `</`, on the first letter of the name.
const readTag = (html, start) => {
  const end = nameEnd(html, start)
  const tag = readAttributes(html, end)
  return tag && { name: lowerAscii(html.slice(start, end)), ...tag }
}

// Where the end tag of a raw text element starts, or -1.
const findEndTag = (html, from, name) => {
  const pattern = new RegExp(`</${name}[\\t\\n\\f\\r />]`, 'ig')
  pattern.lastIndex = from
  const match = pattern.exec(html)
  return match ? match.index : -1
}

// Where a comment that starts at `start` (just after `<!--`) ends, or -1.
// `<!-->` and `<!--->` are complete comments, and `--!>` also ends one.
const COMMENT_END = /--!?>/g
const findCommentEnd = (html, start) => {
  if (html[start] === '>') return start + 1
  if (html.startsWith('->', start)) return start + 2
  COMMENT_END.lastIndex = start
  const match = COMMENT_END.exec(html)
  return match ? COMMENT_END.lastIndex : -1
}

// `<` as text, for markup we won't follow.
const asText = html => html.replace(/</g, '&lt;')

const rewriteHtml = (html, depth = 0) => {
  let out = ''
  let copied = 0
  let pos = 0

  const replace = (start, end, text) => {
    out += html.slice(copied, start) + text
    copied = end
  }

  const rewriteAttributes = (name, attrs) => {
    const rules = rulesFor(name)
    for (const attr of attrs) {
      const rule = rules.get(lowerAscii(attr.name))
      if (!rule) continue

      // Write back the value as we read it, rewritten or not, so the browser
      // can't decode it differently.
      const raw = html.slice(attr.start, attr.end)
      const value = decodeEntities(raw)
      const rewritten = rule(value, depth)
      const escaped = escapeAttr(rewritten ?? value, attr.quote || '"')
      if (escaped === raw) continue

      replace(attr.start, attr.end, attr.quote ? escaped : `"${escaped}"`)
    }
  }

  while ((pos = html.indexOf('<', pos)) !== -1) {
    const lt = pos
    const next = html[lt + 1]
    let end = -1

    if (isAsciiAlpha(next)) {
      // A start tag.
      // Look at the name first. Reading on starts right after this `<`, so
      // reading all of the tag here takes far too long when there are many.
      if (UNSUPPORTED.has(lowerAscii(html.slice(lt + 1, nameEnd(html, lt + 1))))) {
        replace(lt, lt + 1, '&lt;')
        pos = lt + 1
        continue
      }

      const tag = readTag(html, lt + 1)
      if (!tag) break

      let close = tag.end
      if (RAW_TEXT.has(tag.name)) {
        close = findEndTag(html, tag.end, tag.name)
        if (close === -1) break
      }

      rewriteAttributes(tag.name, tag.attrs)

      if (tag.name === 'style') {
        const css = rewriteCss(html.slice(tag.end, close))
        if (css !== null) replace(tag.end, close, css)
      }

      pos = close
      continue
    }

    if (next === '/') {
      if (isAsciiAlpha(html[lt + 2])) {
        // An end tag. Its attributes don't do anything, but they're read
        // the same way, quotes and all.
        const tag = readTag(html, lt + 2)
        if (tag) end = tag.end
      } else if (html[lt + 2] === '>') {
        end = lt + 3
      } else {
        end = html.indexOf('>', lt + 2) + 1 || -1 // A bogus comment.
      }
    } else if (next === '!') {
      end = html.startsWith('--', lt + 2)
        ? findCommentEnd(html, lt + 4)
        : html.indexOf('>', lt + 2) + 1 || -1 // A doctype, CDATA or bogus comment.
    } else if (next === '?') {
      end = html.indexOf('>', lt + 2) + 1 || -1 // A bogus comment.
    } else {
      // Just a `<`.
      pos = lt + 1
      continue
    }

    if (end === -1) break
    pos = end
  }

  // Something runs off the end: an unclosed tag, comment or raw text
  // element. In the page it would swallow the markup after it, so make the
  // rest text.
  if (pos !== -1) replace(pos, html.length, asText(html.slice(pos)))

  return copied ? out + html.slice(copied) : html
}

const rewrite = content => {
  if (!signer || typeof content !== 'string' || !content) return content
  return rewriteHtml(content)
}

// NodeBB also parses posts to send to other servers (ActivityPub notes and
// their markdown source). Those servers fetch the images themselves, and NodeBB
// only attaches an image if its url ends in an image extension, so the
// original urls stay in there.
const isForPage = type => !type || type === 'default'

const parseRaw = async content => rewrite(content)

const parsePost = async data => {
  if (data && data.postData && isForPage(data.type)) data.postData.content = rewrite(data.postData.content)
  return data
}

// NodeBB doesn't run the parse hooks on chat messages from other servers. Their
// ids are urls rather than numbers.
const parseMessages = async data => {
  const messages = (data && data.messages) || []
  messages.forEach(message => {
    if (message && !/^[0-9]+$/.test(String(message.mid))) message.content = rewrite(message.content)
  })
  return data
}

const parseSignature = async data => {
  if (data && data.userData) data.userData.signature = rewrite(data.userData.signature)
  return data
}

const parseAboutMe = async content => rewrite(content)

exports.setCamoUrl     = setCamoUrl
exports.cleanHost      = cleanHost
exports.decodeEntities = decodeEntities
exports.rewrite        = rewrite
exports.isForPage      = isForPage
exports.parseRaw       = parseRaw
exports.parsePost      = parsePost
exports.parseSignature = parseSignature
exports.parseAboutMe   = parseAboutMe
exports.parseMessages  = parseMessages
