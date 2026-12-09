<div class="acp-page-container">
	<!-- IMPORT admin/partials/settings/header.tpl -->

	<div class="row m-0">
		<div id="spy-container" class="col-12 col-md-8 px-0 mb-4" tabindex="0">
			<form role="form" id="camo">
				<div class="mb-4">
					<h5 class="fw-bold tracking-tight settings-header">Camo Plugin Settings</h5>

					<div class="alert alert-warning">
						For assistance setting up this plugin, please view <a href="https://community.nodebb.org/topic/8297/nodebb-plugin-camo-make-embedded-images-look-secure">the guide here</a>.
						Images are only rewritten once both a host and a key are set.
					</div>
					<div class="mb-3">
						<label class="form-label" for="host">go-camo Host</label>
						<input type="text" class="form-control" data-key="host" id="host" placeholder="https://camo.example.tld/">
						<p class="form-text">The public address of your <a href="https://github.com/cactus/go-camo">go-camo</a> server, whether you run it yourself or let this plugin run it (below).</p>
					</div>
					<div class="mb-3">
						<label class="form-label" for="key">HMAC Key</label>
						<input type="text" class="form-control" data-key="key" id="key" placeholder="">
						<p class="form-text">Must match the key go-camo was started with. Leave blank and save to generate a secure key.</p>
					</div>
					<div class="mb-3 form-check">
						<input data-key="https" id="https" type="checkbox" class="form-check-input">
						<label for="https" class="form-check-label">Proxy https images.</label>
					</div>
				</div>

				<div class="mb-4">
					<h5 class="fw-bold tracking-tight settings-header">Internal Proxy (go-camo)</h5>

					<div class="alert alert-warning">
						This plugin can run <a href="https://github.com/cactus/go-camo">go-camo</a> for you, as a separate process from NodeBB, using the key above. Saving these settings (re)starts it, no restart of NodeBB is required.
						The first time it is switched on, the plugin downloads go-camo from its <a href="https://github.com/cactus/go-camo/releases">releases page</a> and checks the file against a known checksum, which needs access to github.com from this server.
						It listens on <code>127.0.0.1</code> only, so point a reverse proxy at it (see below) and set the host above to that address.
					</div>
					<div class="mb-3 form-check">
						<input data-key="useCamoProxy" id="useCamoProxy" type="checkbox" class="form-check-input">
						<label for="useCamoProxy" class="form-check-label">Run go-camo from this plugin.</label>
					</div>
					<div class="mb-3">
						<label class="form-label" for="bin">go-camo Executable</label>
						<input type="text" class="form-control" data-key="bin" id="bin" placeholder="Downloaded automatically">
						<p class="form-text">Leave blank to use the copy this plugin downloads. To use your own, give a full path such as <code>/usr/local/bin/go-camo</code>, or a command on NodeBB's PATH.</p>
					</div>
					<div class="mb-3">
						<label class="form-label" for="port">Port</label>
						<input type="number" class="form-control" data-key="port" id="port" placeholder="8082">
					</div>
				</div>

				<div class="mb-4">
					<h5 class="fw-bold tracking-tight settings-header">NGINX Server Block Generation</h5>

					<div class="alert alert-warning">
						If you are using NGINX, this plugin can copy a correctly formatted server block to your clipboard for you to paste it into your config file.
					</div>
					<div class="mb-3">
						<label class="form-label" for="sslCert">SSL Certificate Location</label>
						<input type="text" class="form-control" data-key="sslCert" id="sslCert" placeholder="/etc/letsencrypt/live/example.com/fullchain.pem">
					</div>
					<div class="mb-3">
						<label class="form-label" for="sslKey">SSL Certificate Key Location</label>
						<input type="text" class="form-control" data-key="sslKey" id="sslKey" placeholder="/etc/letsencrypt/live/example.com/privkey.pem">
					</div>
					<button type="button" class="btn btn-success nginx">Copy NGINX Server Block</button>
				</div>
			</form>
		</div>
	</div>
</div>
