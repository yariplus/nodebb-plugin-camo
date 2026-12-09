# nodebb-plugin-camo

nodebb-plugin-camo is a [NodeBB](https://github.com/NodeBB/NodeBB) plugin for routing embedded images through a [go-camo](https://github.com/cactus/go-camo) image proxy. The plugin can use a go-camo server you run yourself, or start and stop go-camo itself.

The original [camo](https://github.com/atmos/camo) is archived and is no longer supported: urls are generated in go-camo's path format only (classic camo servers accept that format too, but the query string format is gone).

To have the plugin run go-camo, switch on the internal proxy in the plugin settings. The first time, the plugin downloads go-camo 3.1 from its [releases page](https://github.com/cactus/go-camo/releases), checks the archive against a pinned SHA256 and saves the executable to a `go-camo` folder in NodeBB's install directory, where it survives plugin updates. This needs access to github.com from the server and works on Linux (x64, arm64), macOS (arm64), FreeBSD (x64) and Windows (x64). On other platforms, or to use your own copy, set the executable's location in the plugin settings instead.

go-camo listens on `127.0.0.1` only, so put a reverse proxy in front of it.

### Requirements
nodebb-plugin-camo requires the following software to be installed:

`NodeBB version 4.0.0 or greater.`

### Configuration

[See documentation](https://community.nodebb.org/topic/8297/nodebb-plugin-camo-make-embedded-images-look-secure)

### Tests

`npm test` runs the tests with Node's built-in test runner. They cover url signing, content rewriting, and the checks made on the go-camo download, and need neither NodeBB nor network access.

### Contributing

Interested in contributing to nodebb-plugin-camo? Contributions are welcome, and are accepted via pull requests. Please [review these guidelines](https://github.com/panascais-incubator/nodebb-plugin-camo/blob/master/contributing.md) before submitting any pull requests.

### License
Code licensed under [MIT](https://github.com/panascais-incubator/nodebb-plugin-camo/blob/master/license.md), documentation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
