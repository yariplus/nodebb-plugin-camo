'use strict'

define('admin/plugins/camo', ['settings', 'alerts', 'translator'], function (settings, alerts, translator) {
  const ACP = {}

  // Use 127.0.0.1 rather than localhost, which can resolve to ::1 first, and
  // go-camo only listens on IPv4 loopback.
  const nginxTemplate = [
    'server {',
    '    listen 443 ssl;',
    '    listen [::]:443 ssl;',
    '    server_name <domain>;',
    '    access_log off;',
    '',
    '    ssl_certificate           <cert>;',
    '    ssl_certificate_key       <key>;',
    '',
    '    location / {',
    '        proxy_redirect                   off;',
    '        proxy_http_version               1.1;',
    '        proxy_pass                       http://127.0.0.1:<port>;',
    '    }',
    '}',
    '',
    '# Optional: send plain http requests to https.',
    '# server {',
    '#     listen 80;',
    '#     listen [::]:80;',
    '#     server_name <domain>;',
    '#     return 301 https://$host$request_uri;',
    '# }',
    '',
  ].join('\n')

  ACP.init = function () {
    const $form = $('#camo')
    const $key = $('#key')
    const $host = $('#host')
    const $bin = $('#bin')
    const $args = $('#args')
    const $port = $('#port')

    // Normalise "camo.example.tld" to "https://camo.example.tld/".
    function validateInputs () {
      let host = $host.val().trim()
      if (!host) return
      if (!/^https?:\/\//.test(host)) host = 'https://' + host
      if (!host.endsWith('/')) host += '/'
      $host.val(host)
    }

    settings.load('camo', $form)

    // The executable, its arguments and the port are kept apart from the other settings.
    socket.emit('admin.settings.getCamo', {}, function (err, data) {
      if (err) return alerts.error(err)
      $bin.val(data.bin)
      $args.val(data.args)
      $port.val(data.port)
      if (!data.canEditExecutable) {
        $bin.prop('disabled', true)
        $args.prop('disabled', true)
        $port.prop('disabled', true)
        $('#camo-admin-only').removeClass('d-none')
      }
    })

    $('#save').on('click', function (ev) {
      ev.preventDefault()
      validateInputs()

      // First save with the proxy on downloads go-camo, which can take a bit.
      const $save = $(this).prop('disabled', true)

      settings.save('camo', $form, function (err) {
        if (err) {
          $save.prop('disabled', false)
          return alerts.error(err)
        }

        const data = $bin.prop('disabled') ? {} : { bin: $bin.val(), args: $args.val(), port: $port.val() }

        socket.emit('admin.settings.syncCamo', data, function (err, result) {
          $save.prop('disabled', false)
          if (err) return alerts.error(err)
          // The server generates a key if it was left blank.
          if (result && result.key) $key.val(result.key)
          if (result && result.goCamo && result.goCamo.downloaded) {
            alerts.success(translator.compile('camo:downloaded-go-camo', result.goCamo.version, result.goCamo.path))
          } else {
            alerts.success('[[camo:saved]]')
          }
        })
      })
    })

    $form.find('.nginx').on('click', function () {
      validateInputs()

      const values = {
        cert: $('#sslCert').val(),
        key: $('#sslKey').val(),
        domain: $host.val().replace(/(?:https?:)?\/\/|\//g, ''),
        port: $('#port').val() || '8082',
      }

      // A replacer function, so that `$` in a value is taken literally.
      const block = nginxTemplate.replace(/<(cert|key|domain|port)>/g, function (match, name) {
        return values[name]
      })

      navigator.clipboard.writeText(block).then(function () {
        alerts.success('[[camo:nginx-copied]]')
      }, function () {
        alerts.error('[[camo:nginx-copy-failed]]')
      })
    })
  }

  return ACP
})
