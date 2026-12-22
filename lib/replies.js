// NodeBB gets a new reply ready for other servers (ActivityPub) as soon as it's
// posted. It does so in the object that it's also sending to the people reading
// the topic, and making notifications and their emails from. Those can then
// have the version for other servers, which keeps the original image urls. As
// of 4.17 that no longer happens to readers, but it does to notifications.

const { cover } = require('./link-previews')
const { rewrite } = require('./parser')

const posts = require.main.require('./src/posts')

// Runs for every reader, on their own copy of the post.
const coverNewPost = async data => {
  if (data && data.post && data.post.content) data.post.content = cover(data.post.content)
  return data
}

// NodeBB still changes notifications (tags, translations, urls) before it shows
// or emails them, so these run at the very end.

const coverNotifications = async data => {
  for (const notification of (data && data.notifications) || []) {
    for (const field of ['bodyShort', 'bodyLong']) {
      if (notification && notification[field]) notification[field] = rewrite(notification[field])
    }
  }
  return data
}

const coverEmail = async data => {
  const { template, params } = data || {}
  if (template === 'notification' && params && params.body) {
    // Show the same as on the page. Not for translation keys: sanitizing breaks
    // those with commas in them, and they're escaped later on.
    const isKey = params.notification && params.notification.txBodyLong
    params.body = rewrite(isKey ? params.body : posts.sanitize(params.body))
  }
  return data
}

exports.coverEmail = coverEmail
exports.coverNewPost = coverNewPost
exports.coverNotifications = coverNotifications
