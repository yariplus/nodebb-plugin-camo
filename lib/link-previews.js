// nodebb-plugin-link-preview comes with NodeBB. When a post has a link it
// hasn't seen before, it lets the post through without a preview, fetches the
// page, and then builds the post again from the content it was given, before
// our parse hook ran. That goes straight into the post cache, and to everyone
// who has the topic open, without running the parse hooks. So the content is
// also rewritten in those two places. Rewriting twice does no harm: images that
// already point at go-camo are left alone.

const { rewrite, isForPage } = require('./parser')

const postCache = require.main.require('./src/posts/cache')
const sockets   = require.main.require('./src/socket.io')

let covered = false

const coverLinkPreviews = () => {
  if (covered) return
  covered = true

  const cache = postCache.getOrCreate()
  const { set } = cache
  cache.set = (key, content, ...rest) => {
    // Keys look like `<post id>|<parse type>`.
    const type = String(key).split('|').pop()
    return set.call(cache, key, isForPage(type) ? rewrite(content) : content, ...rest)
  }

  const inRoom = sockets.in
  sockets.in = (...rooms) => {
    const target = inRoom.apply(sockets, rooms)
    if (!target) return target

    const { emit } = target
    target.emit = (event, data, ...rest) => {
      if (event === 'event:post_edited' && data && data.post) {
        data = { ...data, post: { ...data.post, content: rewrite(data.post.content) } }
      }
      return emit.call(target, event, data, ...rest)
    }
    return target
  }
}

exports.coverLinkPreviews = coverLinkPreviews
