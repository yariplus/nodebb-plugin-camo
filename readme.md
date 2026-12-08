# nodebb-plugin-camo

nodebb-plugin-camo is a [NodeBB](https://github.com/NodeBB/NodeBB) plugin for routing embedded images through a [go-camo](https://github.com/cactus/go-camo) image proxy. The plugin can use a go-camo server you run yourself, or start and stop go-camo itself.

The original [camo](https://github.com/atmos/camo) is archived and is no longer supported: urls are generated in go-camo's path format only (classic camo servers accept that format too, but the query string format is gone).

go-camo is not bundled. To have the plugin run it, [download a release](https://github.com/cactus/go-camo/releases) for your server and set the executable's location in the plugin settings. It listens on `127.0.0.1` only, so put a reverse proxy in front of it.

### Requirements
nodebb-plugin-camo requires the following software to be installed:

`NodeBB version 4.0.0 or greater.`

### Configuration

[See documentation](https://community.nodebb.org/topic/8297/nodebb-plugin-camo-make-embedded-images-look-secure)

### Contributing

Interested in contributing to nodebb-plugin-camo? Contributions are welcome, and are accepted via pull requests. Please [review these guidelines](https://github.com/panascais-incubator/nodebb-plugin-camo/blob/master/contributing.md) before submitting any pull requests.

### License
Code licensed under [MIT](https://github.com/panascais-incubator/nodebb-plugin-camo/blob/master/license.md), documentation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
