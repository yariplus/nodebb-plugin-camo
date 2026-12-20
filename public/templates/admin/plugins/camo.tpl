<div class="acp-page-container">
	<!-- IMPORT admin/partials/settings/header.tpl -->

	<div class="row m-0">
		<div id="spy-container" class="col-12 col-md-8 px-0 mb-4" tabindex="0">
			<form role="form" id="camo">
				<div class="mb-4">
					<h5 class="fw-bold tracking-tight settings-header">{{tx("camo:settings")}}</h5>

					<div class="alert alert-warning">{{tx("camo:setup-help")}}</div>
					<div class="mb-3">
						<label class="form-label" for="host">{{tx("camo:host")}}</label>
						<input type="text" class="form-control" name="host" id="host" placeholder="https://camo.example.tld/">
						<p class="form-text">{{tx("camo:host-help")}}</p>
					</div>
					<div class="mb-3">
						<label class="form-label" for="key">{{tx("camo:key")}}</label>
						<input type="text" class="form-control" name="key" id="key" autocomplete="off" spellcheck="false">
						<p class="form-text">{{tx("camo:key-help")}}</p>
					</div>
					<div class="mb-3 form-check">
						<input name="https" id="https" type="checkbox" class="form-check-input">
						<label for="https" class="form-check-label">{{tx("camo:https")}}</label>
						<p class="form-text">{{tx("camo:https-help")}}</p>
					</div>
				</div>

				<div class="mb-4">
					<h5 class="fw-bold tracking-tight settings-header">{{tx("camo:internal-proxy")}}</h5>

					<div class="alert alert-warning">{{tx("camo:internal-proxy-help")}}</div>
					<div class="mb-3 form-check">
						<input name="useCamoProxy" id="useCamoProxy" type="checkbox" class="form-check-input">
						<label for="useCamoProxy" class="form-check-label">{{tx("camo:use-camo-proxy")}}</label>
					</div>
					<div class="mb-3">
						<label class="form-label" for="maxSize">{{tx("camo:max-size")}}</label>
						<input type="number" class="form-control" name="maxSize" id="maxSize" min="0" placeholder="20">
						<p class="form-text">{{tx("camo:max-size-help")}}</p>
					</div>

					<!-- Not part of the settings hash: saved through admin.settings.syncCamo, by administrators only. -->
					<p class="form-text text-warning d-none" id="camo-admin-only">{{tx("camo:admin-only")}}</p>
					<div class="mb-3">
						<label class="form-label" for="port">{{tx("camo:port")}}</label>
						<input type="number" class="form-control" id="port" min="1024" max="65535" placeholder="8082">
						<p class="form-text">{{tx("camo:port-help")}}</p>
					</div>
					<div class="mb-3">
						<label class="form-label" for="bin">{{tx("camo:bin")}}</label>
						<input type="text" class="form-control" id="bin" placeholder="{{tx("camo:bin-placeholder")}}" spellcheck="false">
						<p class="form-text">{{tx("camo:bin-help")}}</p>
					</div>
					<div class="mb-3">
						<label class="form-label" for="args">{{tx("camo:args")}}</label>
						<input type="text" class="form-control" id="args" placeholder="{{tx("camo:args-placeholder")}}" spellcheck="false">
						<p class="form-text">{{tx("camo:args-help")}}</p>
					</div>
				</div>

				<div class="mb-4">
					<h5 class="fw-bold tracking-tight settings-header">{{tx("camo:nginx")}}</h5>

					<div class="alert alert-warning">{{tx("camo:nginx-help")}}</div>
					<div class="mb-3">
						<label class="form-label" for="sslCert">{{tx("camo:ssl-cert")}}</label>
						<input type="text" class="form-control" name="sslCert" id="sslCert" placeholder="/etc/letsencrypt/live/example.com/fullchain.pem">
					</div>
					<div class="mb-3">
						<label class="form-label" for="sslKey">{{tx("camo:ssl-key")}}</label>
						<input type="text" class="form-control" name="sslKey" id="sslKey" placeholder="/etc/letsencrypt/live/example.com/privkey.pem">
					</div>
					<button type="button" class="btn btn-success nginx">{{tx("camo:copy-nginx")}}</button>
				</div>
			</form>
		</div>
	</div>
</div>
