'use strict'

define('admin/plugins/camo', ['settings', 'alerts'], function (settings, alerts) {
  const ACP = {}

  const nginxTemplate = [
    'server {',
    '    listen 443 ssl;',
    '    listen [::]:443 ssl;',
    '    server_name <domain>;',
    '    access_log off;',
    '    error_log /dev/null;',
    '',
    '    ssl_certificate           <cert>;',
    '    ssl_certificate_key       <key>;',
    '',
    '    location / {',
    '        proxy_redirect                   off;',
    '        proxy_http_version               1.1;',
    '        proxy_pass                       http://localhost:<port>;',
    '    }',
    '}',
    '',
  ].join('\n')

  ACP.init = function () {
    const $form = $('#camo')
    const $key = $form.find('[data-key="key"]')
    const $host = $form.find('[data-key="host"]')

    // Normalise "camo.example.tld" to "https://camo.example.tld/".
    function validateInputs () {
      let host = $host.val().trim()
      if (!host) return
      if (!/^https?:\/\//.test(host)) host = 'https://' + host
      if (!host.endsWith('/')) host += '/'
      $host.val(host)
    }

    settings.sync('camo', $form)

    $('#save').on('click', function () {
      validateInputs()

      // The first save with the internal proxy on downloads go-camo, which can take a while.
      const $save = $(this).prop('disabled', true)

      settings.persist('camo', $form, function () {
        socket.emit('admin.settings.syncCamo', {}, function (err, data) {
          $save.prop('disabled', false)
          if (err) return alerts.error(err)
          // The server generates a key if it was left blank.
          if (data && data.key) $key.val(data.key)
          if (data && data.goCamo && data.goCamo.downloaded) {
            alerts.success('Downloaded go-camo ' + data.goCamo.version + ' to ' + data.goCamo.path)
          }
        })
      })
    })

    $form.find('.nginx').on('click', function () {
      validateInputs()

      const block = nginxTemplate
        .replace('<cert>', $form.find('[data-key="sslCert"]').val())
        .replace('<key>', $form.find('[data-key="sslKey"]').val())
        .replace('<domain>', $host.val().replace(/(?:https?:)?\/\/|\//g, ''))
        .replace('<port>', $form.find('[data-key="port"]').val() || '8082')

      navigator.clipboard.writeText(block).then(function () {
        alerts.success('NGINX server block copied to clipboard.')
      }, function () {
        alerts.error('Could not copy to clipboard.')
      })
    })
  }

  return ACP
})
