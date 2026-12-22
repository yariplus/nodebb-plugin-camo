# nodebb-plugin-camo

nodebb-plugin-camo is a [NodeBB](https://github.com/NodeBB/NodeBB) plugin for routing embedded images through a [go-camo](https://github.com/cactus/go-camo) image proxy. The plugin can use a go-camo server you run yourself, or start and stop go-camo itself.

The original [camo](https://github.com/atmos/camo) is archived and is no longer supported: urls are generated in go-camo's path format only (classic camo servers accept that format too, but the query string format is gone).

### Requirements

NodeBB 4.15.0 or later. The settings page uses the `tx` template helper added in 4.15, and works with NodeBB 4.17, which removed the settings functions that 2.0.0 relied on. Forums on older NodeBB 4 versions can stay on 2.0.0.

### Setup

1. Pick a public address for go-camo, such as `https://camo.example.com/`, and point its DNS at your server.
2. In the admin control panel, open **Plugins > Camo**, leave the **HMAC Key** blank and save. That generates a key.
3. Either run go-camo yourself with the same key (`GOCAMO_HMAC=<key> go-camo --listen=127.0.0.1:8082`), or tick **Run go-camo from this plugin** and save. The first time, the plugin downloads go-camo 3.1 from its [releases page](https://github.com/cactus/go-camo/releases), checks the archive against a pinned SHA256 and saves the executable to a `go-camo` folder in NodeBB's install directory, where it survives plugin updates. This needs access to github.com from the server and works on Linux (x64, arm64), macOS (arm64), FreeBSD (x64) and Windows (x64). On other platforms, or to use your own copy, set the executable's location in the plugin settings instead.
4. go-camo listens on `127.0.0.1` only, so put a reverse proxy in front of it. For NGINX, enter the address from step 1 as the **go-camo Host**, fill in the certificate paths and use **Copy NGINX Server Block** to get a server block to paste into your config. `curl -I https://camo.example.com/healthcheck` should then answer with a 200 status.
5. Save with the **go-camo Host** filled in. Images in posts, signatures, about me text and chat messages now load through go-camo. By default only `http` images are proxied; tick **Proxy https images** to proxy every external image. Images from the forum itself and from the go-camo host are never proxied.

### What is proxied

Images in `<img>` (`src` and `srcset`), `<picture>` sources, video posters, image inputs, `background` attributes, `<link>` tags, iframe `srcdoc` documents, and `url()`, `image-set()` and other CSS images in `style` attributes and `<style>` elements are rewritten, including protocol-relative and other relative forms that point off the forum. Only images go through go-camo: iframes, embeds, audio and video still load from their own servers, as do images NodeBB shows outside parsed content, such as avatars and topic thumbnails. The previews made by nodebb-plugin-link-preview are covered, including those of attachments to federated (ActivityPub) posts. So are notifications and the emails made from them.

Posts sent to other servers over ActivityPub keep their original image urls. Those servers fetch the images themselves, and many only show an image if its url ends in an image extension. About me texts and category descriptions are sent with go-camo urls, as NodeBB doesn't tell the plugin who they are for.

go-camo refuses a few kinds of url, such as hostnames with an underscore and urls with a user name in them. Those images don't load.

Content is read the way a browser reads it, HTML and CSS escapes included. NodeBB's sanitizer normally removes anything unusual first, but if other markup gets through, the plugin errs on the side of showing it as text: inline SVG and MathML, `<script>`, `<noscript>`, `<select>`, `<base>`, `<plaintext>` and `<frameset>` tags, and anything left unclosed at the end of a post.

### Security notes

Any user who can post an image can have the forum sign its url, so go-camo will fetch any url a user chooses. go-camo refuses loopback, private (RFC 1918), link-local and other non-public addresses, including through DNS, but it cannot know about internal services on public addresses. If the server can reach such services, add a `--filter-ruleset` file (see the [go-camo docs](https://github.com/cactus/go-camo#configuring)) or run go-camo where it cannot reach them.

Keep the HMAC key secret: anyone who has it can use your go-camo server as an open proxy. Saving with a blank key generates a new one; images in cached posts are re-signed automatically.

The plugin starts go-camo with a 20 MB image size limit, which you can change in the settings. Only administrators can change the go-camo executable, its extra arguments and the port it listens on, which has to be from 1024 to 65535 and can't be NodeBB's own. Users with the delegated **admin:settings** privilege can change the other settings.

### Tests

`npm test` runs the tests with Node's built-in test runner. They cover url signing, content rewriting, settings storage, starting and stopping go-camo, and the checks made on the go-camo download, and need neither NodeBB nor network access.

### Contributing

Interested in contributing to nodebb-plugin-camo? Contributions are welcome, and are accepted via pull requests. Please [review these guidelines](https://github.com/yariplus/nodebb-plugin-camo/blob/master/contributing.md) before submitting any pull requests.

### License
Code licensed under [MIT](https://github.com/yariplus/nodebb-plugin-camo/blob/master/license.md), documentation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
