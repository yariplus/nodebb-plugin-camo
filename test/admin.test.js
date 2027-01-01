'use strict'

// The settings page's script, with just enough of a page to copy the NGINX block.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const source = fs.readFileSync(path.join(__dirname, '../public/js/admin.js'), 'utf8')

// The block that "Copy NGINX Server Block" copies for a go-camo Host.
async function copiedBlock (host) {
  const values = { '#host': host, '#port': '8082', '#sslCert': '', '#sslKey': '' }
  let click
  let copied

  const $ = (selector) => {
    const element = {
      val (value) {
        if (value === undefined) return values[selector] || ''
        values[selector] = value
        return element
      },
      on: () => element,
      prop: () => element,
      find: found => found === '.nginx' ? { on: (event, handler) => { click = handler } } : element,
      css: () => element,
      get: () => ({}),
    }
    return element
  }

  let page
  vm.runInNewContext(source, {
    $,
    URL,
    define: (name, deps, factory) => {
      page = factory({ load () {} }, { success () {}, error () {} }, {})
    },
    socket: { on () {}, off () {}, emit () {} },
    window: { location: { host: 'forum.example.com' } },
    navigator: { clipboard: { writeText: async (text) => { copied = text } } },
  })
  page.init()
  click()
  return copied
}

const locationOf = async host => (await copiedBlock(host)).match(/location (.*) \{/)[1]

test('the NGINX block has the path as NGINX compares it', async () => {
  assert.equal(await locationOf('http://camo.example.com:8081'), '/')
  assert.equal(await locationOf('http://camo.example.com:8081/p/'), '/p/')
  assert.equal(await locationOf('http://camo.example.com:8081/img proxy/'), '"/img proxy/"')
  assert.equal(await locationOf('http://camo.example.com:8081/img%20proxy/'), '"/img proxy/"')
  assert.equal(await locationOf('http://camo.example.com:8081/käse/'), '/käse/')
  // On the forum's own address, which gets only the location.
  assert.equal(await locationOf('https://forum.example.com/img proxy/'), '"/img proxy/"')
  // Not something that can be decoded.
  assert.equal(await locationOf('http://camo.example.com:8081/100%/'), '/100%/')
})
