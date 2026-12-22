// nodebb-plugin-link-preview comes with NodeBB. When a post has a link it
// hasn't seen before, it lets the post through without a preview, fetches the
// page, and then builds the post again from the content it was given, before
// our parse hook ran. That goes straight into the post cache, and to everyone
// who has the topic open, without running the parse hooks. So the content is
// also rewritten in those two places. Rewriting twice does no harm: images that
// already point at go-camo are left alone.
//
// NodeBB uses the same two places for posts that did go through the hooks.
// Those stay as they are: a plugin whose hook runs after ours may have added
// markup that rewriting would turn into text.

const { rewrite, isForPage } = require('./parser')

const postCache = require.main.require('./src/posts/cache')
const sockets   = require.main.require('./src/socket.io')

let covered = false

// What the hooks made of the last posts.
const MAX_FINISHED = 500
const finished = new Set()

// Runs as the very last parse hook.
const notePost = async data => {
  if (data && data.postData && isForPage(data.type)) {
    // Removed first, so that content that was already here counts as new.
    finished.delete(data.postData.content)
    finished.add(data.postData.content)
    if (finished.size > MAX_FINISHED) finished.delete(finished.values().next().value)
  }
  return data
}

// The same reply is often covered once for every reader, so keep the last one.
let last = null
const cover = content => {
  if (finished.has(content)) return content
  if (!last || last.content !== content) last = { content, covered: rewrite(content) }
  return last.covered
}

// For when the settings change: images that were left alone may need the proxy now.
const forgetPosts = () => {
  finished.clear()
  last = null
}

const coverLinkPreviews = () => {
  if (covered) return
  covered = true

  const cache = postCache.getOrCreate()
  const { set } = cache
  cache.set = (key, content, ...rest) => {
    // Keys look like `<post id>|<parse type>`.
    const type = String(key).split('|').pop()
    return set.call(cache, key, isForPage(type) ? cover(content) : content, ...rest)
  }

  const inRoom = sockets.in
  sockets.in = (...rooms) => {
    const target = inRoom.apply(sockets, rooms)
    if (!target) return target

    const { emit } = target
    target.emit = (event, ...args) => {
      const [data] = args
      if (event === 'event:post_edited' && data && data.post) {
        args[0] = { ...data, post: { ...data.post, content: cover(data.post.content) } }
      }
      return emit.call(target, event, ...args)
    }
    return target
  }
}

exports.cover = cover
exports.coverLinkPreviews = coverLinkPreviews
exports.forgetPosts = forgetPosts
exports.notePost = notePost
