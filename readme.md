# nodebb-plugin-camo

nodebb-plugin-camo is a [NodeBB](https://github.com/NodeBB/NodeBB) plugin for routing embedded images through a [go-camo](https://github.com/cactus/go-camo) image proxy. The plugin can use a go-camo server you run yourself, or start and stop go-camo itself.

The original [camo](https://github.com/atmos/camo) is archived and is no longer supported: urls are generated in go-camo's path format only (classic camo servers accept that format too, but the query string format is gone).

### Requirements

NodeBB 4.15.0 or later. The settings page uses the `tx` template helper added in 4.15, and works with NodeBB 4.17, which removed the settings functions that 2.0.0 relied on. Forums on older NodeBB 4 versions can stay on 2.0.0.

### Setup

1. Pick a public address for go-camo, such as `https://camo.example.com/`, and point its DNS at your server.
2. In the admin control panel, open **Plugins > Camo** and enter that address as the **go-camo Host**. Leave the **HMAC Key** blank: saving generates one.
3. Either run go-camo yourself with the same key (`GOCAMO_HMAC=<key> go-camo --listen=127.0.0.1:8082`), or tick **Run go-camo from this plugin** and save. The first time, the plugin downloads go-camo 3.1 from its [releases page](https://github.com/cactus/go-camo/releases), checks the archive against a pinned SHA256 and saves the executable to a `go-camo` folder in NodeBB's install directory, where it survives plugin updates. This needs access to github.com from the server and works on Linux (x64, arm64), macOS (arm64), FreeBSD (x64) and Windows (x64). On other platforms, or to use your own copy, set the executable's location in the plugin settings instead.
4. go-camo listens on `127.0.0.1` only, so put a reverse proxy in front of it. For NGINX, fill in the certificate paths and use **Copy NGINX Server Block** to get a server block to paste into your config.
5. Save. Images in posts, signatures, about me text and chat messages now load through go-camo. By default only `http` images are proxied; tick **Proxy https images** to proxy every external image. Images from the forum itself and from the go-camo host are never proxied.

The plugin starts go-camo with a 20 MB image size limit, which you can change in the settings. Only administrators can change the go-camo executable and its extra arguments. Users with the delegated **admin:settings** privilege can change the other settings.

### Tests

`npm test` runs the tests with Node's built-in test runner. They cover url signing, content rewriting, settings storage, starting and stopping go-camo, and the checks made on the go-camo download, and need neither NodeBB nor network access.

### Contributing

Interested in contributing to nodebb-plugin-camo? Contributions are welcome, and are accepted via pull requests. Please [review these guidelines](https://github.com/yariplus/nodebb-plugin-camo/blob/master/contributing.md) before submitting any pull requests.

### License
Code licensed under [MIT](https://github.com/yariplus/nodebb-plugin-camo/blob/master/license.md), documentation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
