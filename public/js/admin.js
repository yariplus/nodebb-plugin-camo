'use strict'

define('admin/plugins/camo', ['settings', 'alerts', 'translator'], function (settings, alerts, translator) {
  const ACP = {}

  // Use 127.0.0.1 rather than localhost, which can resolve to ::1 first, and
  // go-camo only listens on IPv4 loopback.
  const nginxTemplate = [
    'server {',
    '    listen <listen> ssl;',
    '    listen [::]:<listen> ssl;',
    '    server_name <domain>;',
    '    access_log off;',
    '',
    '    ssl_certificate           <cert>;',
    '    ssl_certificate_key       <key>;',
    '',
    '    location <path> {',
    '        proxy_redirect                   off;',
    '        proxy_http_version               1.1;',
    '        proxy_pass                       http://127.0.0.1:<port>/;',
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

  // Browsers only have navigator.clipboard on https pages and localhost, and
  // admins may well set this up before the forum has a certificate.
  function copyText (text) {
    if (navigator.clipboard) return navigator.clipboard.writeText(text)

    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    return copied ? Promise.resolve() : Promise.reject(new Error('copy failed'))
  }

  ACP.init = function () {
    const $form = $('#camo')
    const $key = $('#key')
    const $host = $('#host')
    const $bin = $('#bin')
    const $args = $('#args')
    const $port = $('#port')
    const $save = $('#save')

    // Normalise "camo.example.tld" to "https://camo.example.tld/".
    function validateInputs () {
      let host = $host.val().trim()
      if (!host) return
      if (!/^https?:\/\//i.test(host)) host = 'https://' + host
      $host.val(host.replace(/\/*$/, '/'))
    }

    // Saving a form that hasn't been filled in yet would erase the settings, so
    // Save stays off until both loads are done, and if either fails.
    let loading = 2
    $save.prop('disabled', true)

    function loaded () {
      loading--
      if (!loading) $save.prop('disabled', false)
    }

    settings.load('camo', $form, function (err) {
      if (err) return alerts.error(err)
      loaded()
    })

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
      loaded()
    })

    $save.on('click', function (ev) {
      ev.preventDefault()
      validateInputs()

      // settings.save() never calls back when a field is invalid.
      if (!$form.get(0).reportValidity()) return

      // First save with the proxy on downloads go-camo, which can take a bit.
      $save.prop('disabled', true)

      settings.save('camo', $form, function (err) {
        if (err) {
          $save.prop('disabled', false)
          return alerts.error(err)
        }

        const data = $bin.prop('disabled') ? {} : { bin: $bin.val(), args: $args.val(), port: $port.val() }

        socket.emit('admin.settings.syncCamo', data, function (err, result) {
          $save.prop('disabled', false)
          if (err) return alerts.error(err)
          // The server generates a key if it was left blank. Don't touch one that
          // was typed in while we were waiting.
          if (result && result.key && !$key.val().trim()) $key.val(result.key)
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

      let url
      try {
        url = new URL($host.val())
      } catch (err) {
        url = { hostname: '<domain>', port: '', pathname: '/' }
      }

      const values = {
        cert: $('#sslCert').val(),
        key: $('#sslKey').val(),
        listen: url.port || '443',
        domain: url.hostname,
        path: url.pathname,
        port: $('#port').val() || '8082',
      }

      // A replacer function, so that `$` in a value is taken literally.
      const block = nginxTemplate.replace(/<(listen|cert|key|domain|path|port)>/g, function (match, name) {
        return values[name]
      })

      copyText(block).then(function () {
        alerts.success('[[camo:nginx-copied]]')
      }, function () {
        alerts.error('[[camo:nginx-copy-failed]]')
      })
    })
  }

  return ACP
})
