import assert from 'node:assert/strict'
import { isPrivateOrReservedIp, validateExtensionFetchUrl, performExtensionFetch } from './extensionFetch.js'

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

await check('isPrivateOrReservedIp blocks loopback, RFC1918, link-local, Tailscale, IPv4-mapped IPv6 and allows public IPs', () => {
  for (const blocked of [
    '127.0.0.1', '127.0.1.1', '10.0.0.1', '172.16.0.1', '172.31.255.254',
    '192.168.1.15', '169.254.169.254', '100.64.0.1', '100.117.224.46', '100.127.255.254',
    '0.0.0.0', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:192.168.1.1'
  ]) {
    assert.equal(isPrivateOrReservedIp(blocked), true, `expected ${blocked} to be blocked`)
  }
  for (const allowed of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '100.63.255.255', '100.128.0.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateOrReservedIp(allowed), false, `expected ${allowed} to be allowed`)
  }
})

await check('validateExtensionFetchUrl rejects non-http(s), localhost, single-label hosts, and private IPs', () => {
  assert.equal(validateExtensionFetchUrl('file:///etc/passwd').ok, false)
  assert.equal(validateExtensionFetchUrl('extension://foo/bar.js').ok, false)
  assert.equal(validateExtensionFetchUrl('http://localhost:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://127.0.0.1:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://100.117.224.46:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://router/admin').ok, false)
  assert.equal(validateExtensionFetchUrl('https://example.com/feed.xml').ok, true)
})

await check('performExtensionFetch blocks DNS rebinding to private IPs', async () => {
  await assert.rejects(
    performExtensionFetch('https://rebind.example.test/api', {}, {
      lookupImpl: async () => [{ address: '127.0.0.1' }],
      fetchImpl: async () => { throw new Error('should not fetch') }
    }),
    /private or local IP/i
  )
})

await check('performExtensionFetch blocks redirects to private IPs', async () => {
  await assert.rejects(
    performExtensionFetch('https://public.example.test/start', {}, {
      lookupImpl: async () => [{ address: '93.184.216.34' }],
      fetchImpl: async () => new Response('', { status: 302, headers: { location: 'http://127.0.0.1:8787/health.json' } })
    }),
    /private or local/i
  )
})

await check('performExtensionFetch follows safe public redirects, strips cookie headers, and returns Uint8Array body + headers', async () => {
  const seen = []
  const out = await performExtensionFetch('https://public.example.test/old', {
    headers: { Accept: 'application/xml', Cookie: 'session=secret' }
  }, {
    lookupImpl: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async (url, init) => {
      seen.push({ url, headers: init.headers })
      if (url.endsWith('/old')) {
        return new Response('', { status: 302, headers: { location: 'https://cdn.example.test/feed.xml' } })
      }
      return new Response('<rss>ok</rss>', {
        status: 200,
        headers: { 'content-type': 'application/rss+xml', 'set-cookie': 'track=1' }
      })
    }
  })

  assert.equal(seen.length, 2)
  assert.equal(seen[0].headers.Cookie, undefined, 'request Cookie header stripped')
  assert.equal(seen[0].headers.Accept, 'application/xml')
  assert.equal(out.ok, true)
  assert.equal(out.status, 200)
  assert.equal(new TextDecoder().decode(out.body), '<rss>ok</rss>')
  assert.ok(out.headers.some(([k, v]) => k.toLowerCase() === 'content-type' && v.includes('rss+xml')))
  assert.ok(!out.headers.some(([k]) => k.toLowerCase() === 'set-cookie'), 'response Set-Cookie stripped')
})

console.log(`extensionFetch.selftest: ${passed}/${passed} passed`)
