'use strict'

define('admin/plugins/camo', ['settings', 'alerts', 'translator'], function (settings, alerts, translator) {
  const ACP = {}

  // Quotes a value for the NGINX config, if it needs that and isn't quoted yet.
  function quote (value) {
    if (/^(".*"|'.*')$/.test(value)) return value
    return /[\s;{}"'\\]/.test(value) ? '"' + value.replace(/["\\]/g, '\\$&') + '"' : value
  }

  // NGINX compares a location with the decoded address, so "/img%20proxy/" in the
  // config would never match.
  function locationPath (url) {
    try {
      return decodeURIComponent(url.pathname)
    } catch (err) {
      return url.pathname
    }
  }

  // Use 127.0.0.1 rather than localhost, which can resolve to ::1 first, and
  // go-camo only listens on IPv4 loopback.
  function nginxLocation (path, port, indent) {
    return [
      'location ' + quote(path) + ' {',
      '    proxy_redirect                   off;',
      '    proxy_http_version               1.1;',
      '    proxy_pass                       http://127.0.0.1:' + port + '/;',
      '}',
    ].map(function (line) { return indent + line }).join('\n')
  }

  function nginxBlock (url, port, cert, key) {
    // A path on the forum's own address, which has a server block already.
    if (url.host === window.location.host) {
      return '# Goes inside the server block of ' + url.hostname + '.\n' + nginxLocation(locationPath(url), port, '') + '\n'
    }

    const https = url.protocol !== 'http:'
    const listen = (url.port || (https ? '443' : '80')) + (https ? ' ssl' : '')
    const lines = [
      'server {',
      '    listen ' + listen + ';',
      '    listen [::]:' + listen + ';',
      '    server_name ' + url.hostname + ';',
      '    access_log off;',
      '',
    ]
    if (https) {
      lines.push(
        '    ssl_certificate           ' + quote(cert || '<certificate>') + ';',
        '    ssl_certificate_key       ' + quote(key || '<certificate-key>') + ';',
        ''
      )
    }
    lines.push(nginxLocation(locationPath(url), port, '    '), '}', '')
    if (https) {
      lines.push(
        '# Optional: send plain http requests to https.',
        '# server {',
        '#     listen 80;',
        '#     listen [::]:80;',
        '#     server_name ' + url.hostname + ';',
        '#     return 301 https://$host' + (url.port ? ':' + url.port : '') + '$request_uri;',
        '# }',
        ''
      )
    }
    return lines.join('\n')
  }

  // Calls send(done), and fails if the connection drops first, as the answer then
  // never comes.
  function request (send, done) {
    let finished = false

    function finish (err, result) {
      if (finished) return
      finished = true
      socket.off('disconnect', dropped)
      done(err, result)
    }

    function dropped () {
      const err = new Error('[[camo:error-connection]]')
      err.dropped = true
      finish(err)
    }

    socket.on('disconnect', dropped)
    send(finish)
  }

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

    // Turns "camo.example.tld" into "https://camo.example.tld/". In
    // "camo.example.tld:8443" the part before the colon isn't a scheme.
    function tidyHost () {
      let host = $host.val().trim()
      if (!host) return null
      if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(host)) host = 'https://' + host
      host = host.replace(/^(https?):[\\/]*/i, '$1://').replace(/\/*$/, '/')

      let url
      try {
        url = new URL(host)
      } catch (err) {
        return null
      }
      // Such as "http//camo.example.tld". Leave it as it is, for the browser to
      // point out.
      if (/^https?\W*$/.test(url.hostname)) return null

      $host.val(host)
      return url
    }

    // Saving a form that hasn't been filled in yet would erase the settings, so
    // the form and Save stay off until both loads are done, and if either fails.
    let loading = 2
    $save.prop('disabled', true)
    $form.prop('inert', true)
    // Keeps a refused field clear of the bar at the top, and the one at the bottom
    // on phones.
    $form.find('input').css('scroll-margin', '8rem')

    function load (send, done) {
      request(send, function (err, data) {
        if (err && err.dropped) return socket.once('connect', function () { load(send, done) })
        if (err) return alerts.error(err)
        if (done) done(data)
        loading--
        if (loading) return
        $save.prop('disabled', false)
        $form.prop('inert', false)
      })
    }

    load(function (done) { settings.load('camo', $form, done) })

    // The executable, its arguments and the port are kept apart from the other settings.
    load(function (done) { socket.emit('admin.settings.getCamo', {}, done) }, function (data) {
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

    function notSaved (err) {
      alerts.error(err)
      // The admin may be on another page by now.
      if (!$form.get(0).isConnected) return
      $save.prop('disabled', false)
      // Core clears this after its own part of the save.
      app.flags = app.flags || {}
      app.flags._unsaved = true
    }

    $save.on('click', function (ev) {
      ev.preventDefault()
      tidyHost()

      // settings.save() never calls back when a field is invalid.
      if (!$form.get(0).reportValidity()) return

      // First save with the proxy on downloads go-camo, which can take a bit.
      $save.prop('disabled', true)

      const data = $bin.prop('disabled') ? {} : { bin: $bin.val(), args: $args.val(), port: $port.val() }

      request(function (done) { settings.save('camo', $form, done) }, function (err) {
        if (err) return notSaved(err)

        request(function (done) { socket.emit('admin.settings.syncCamo', data, done) }, function (err, result) {
          if (err) return notSaved(err)
          $save.prop('disabled', false)
          // The server generates a key if it was left blank. Don't touch one that
          // was typed in while we were waiting.
          if (!$key.val().trim()) $key.val(result.key)
          if (result.error) {
            alerts.error(result.error)
          } else if (result.goCamo && result.goCamo.downloaded) {
            alerts.success(translator.compile('camo:downloaded-go-camo', result.goCamo.version, result.goCamo.path))
          } else {
            alerts.success('[[camo:saved]]')
          }
        })
      })
    })

    $form.find('.nginx').on('click', function () {
      const url = tidyHost() || { protocol: 'https:', hostname: '<domain>', port: '', pathname: '/' }
      const block = nginxBlock(url, $port.val() || '8082', $('#sslCert').val().trim(), $('#sslKey').val().trim())

      copyText(block).then(function () {
        alerts.success(/<(domain|certificate|certificate-key)>/.test(block) ? '[[camo:nginx-copied-blanks]]' : '[[camo:nginx-copied]]')
      }, function () {
        alerts.error('[[camo:nginx-copy-failed]]')
      })
    })
  }

  return ACP
})
