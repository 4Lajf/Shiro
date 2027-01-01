import assert from 'node:assert/strict'
import { isPublicAddress } from '../../../common/modules/netAddress.js'
import { validateExtensionFetchUrl, performExtensionFetch } from './extensionFetch.js'

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

await check('isPublicAddress refuses loopback, RFC1918, link-local, Tailscale, IPv4-mapped IPv6 and takes public IPs', () => {
  for (const blocked of [
    '127.0.0.1', '127.0.1.1', '10.0.0.1', '172.16.0.1', '172.31.255.254',
    '192.168.1.15', '169.254.169.254', '100.64.0.1', '100.117.224.46', '100.127.255.254',
    '192.0.0.8', '192.0.2.1', '::ffff:192.0.2.1', '0.0.0.0', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'fec0::1',
    '::ffff:127.0.0.1', '::ffff:192.168.1.1', '::127.0.0.1',
    '64:ff9b::127.0.0.1', '64:ff9b:1::1', '2002:7f00:0001::1', '2001:0000::1', '100::1'
  ]) {
    assert.equal(isPublicAddress(blocked), false, `expected ${blocked} to be blocked`)
  }
  for (const allowed of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '100.63.255.255', '100.128.0.1', '192.0.1.1', '192.0.66.2', '192.0.78.24', '2606:4700:4700::1111']) {
    assert.equal(isPublicAddress(allowed), true, `expected ${allowed} to be allowed`)
  }
})

await check('validateExtensionFetchUrl rejects non-http(s), localhost, trailing dots, single-label hosts, and private IPs', () => {
  assert.equal(validateExtensionFetchUrl('file:///etc/passwd').ok, false)
  assert.equal(validateExtensionFetchUrl('extension://foo/bar.js').ok, false)
  assert.equal(validateExtensionFetchUrl('http://localhost:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://localhost.:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://foo.localhost./x').ok, false)
  assert.equal(validateExtensionFetchUrl('http://printer.local./x').ok, false)
  assert.equal(validateExtensionFetchUrl('http://nas.lan/x').ok, false)
  assert.equal(validateExtensionFetchUrl('http://router./admin').ok, false)
  assert.equal(validateExtensionFetchUrl('http://127.0.0.1:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://100.117.224.46:8787/health.json').ok, false)
  assert.equal(validateExtensionFetchUrl('http://router/admin').ok, false)
  assert.equal(validateExtensionFetchUrl('https://example.com/feed.xml').ok, true)
})

await check('performExtensionFetch fails closed when DNS resolution throws or returns empty, sends credentials:omit, and cancels redirect bodies', async () => {
  await assert.rejects(
    performExtensionFetch('https://nxdomain.example.test/api', {}, {
      lookupImpl: async () => { throw new Error('ENOTFOUND') },
      fetchImpl: async () => { throw new Error('should not fetch') }
    }),
    /DNS resolution failed/i
  )
  await assert.rejects(
    performExtensionFetch('https://empty.example.test/api', {}, {
      lookupImpl: async () => [],
      fetchImpl: async () => { throw new Error('should not fetch') }
    }),
    /returned no addresses/i
  )
  let cancelled = false
  const seenInits = []
  const out = await performExtensionFetch('https://public.example.test/r1', {}, {
    lookupImpl: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async (url, init) => {
      seenInits.push(init)
      if (url.endsWith('/r1')) {
        const body = new ReadableStream({
          cancel () { cancelled = true }
        })
        return new Response(body, { status: 302, headers: { location: 'https://public.example.test/r2' } })
      }
      return new Response('ok', { status: 200 })
    }
  })
  assert.equal(out.status, 200)
  assert.equal(cancelled, true, 'unread redirect body must be cancelled')
  assert.equal(seenInits[0].credentials, 'omit')
  assert.equal(seenInits[1].credentials, 'omit')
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

await check('behind a VPN app that answers every name with 198.18.x.x extensions work, and that address itself stays refused', async () => {
  const deps = { lookupImpl: async () => [{ address: '198.18.0.7' }], fetchImpl: async () => new Response('found', { status: 200 }) }
  const res = await performExtensionFetch('https://public.example.test/api', {}, deps)
  assert.equal(new TextDecoder().decode(res.body), 'found')
  await assert.rejects(performExtensionFetch('http://198.18.0.7/api', {}, deps), /private or local/i)
})

await check('performExtensionFetch blocks redirects to private IPs', async () => {
  await assert.rejects(
    performExtensionFetch('https://public.example.test/start', {}, {
      lookupImpl: async () => [{ address: '93.184.216.34' }],
      fetchImpl: async () => new Response('', { status: 302, headers: { location: 'https://127.0.0.1:8787/health.json' } })
    }),
    /private or local/i
  )
})

await check('performExtensionFetch refuses a redirect from https down to http', async () => {
  const fetched = []
  await assert.rejects(
    performExtensionFetch('https://public.example.test/start', {}, {
      lookupImpl: async () => [{ address: '93.184.216.34' }],
      fetchImpl: async (url) => { fetched.push(String(url)); return new Response('', { status: 302, headers: { location: 'http://public.example.test/next' } }) }
    }),
    /insecure redirect/i
  )
  assert.equal(fetched.length, 1, 'the http address is never asked')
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

await check('performExtensionFetch strips Authorization on cross-origin redirect and caps streamed body without Content-Length', async () => {
  const seen = []
  await performExtensionFetch('https://origin-a.example.test/start', {
    headers: { Authorization: 'Bearer secret-token', Accept: 'application/json' }
  }, {
    lookupImpl: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async (url, init) => {
      seen.push({ url, headers: init.headers })
      if (url.includes('origin-a.example.test')) {
        return new Response('', { status: 302, headers: { location: 'https://origin-b.example.test/dest' } })
      }
      return new Response('{}', { status: 200 })
    }
  })
  assert.equal(seen.length, 2)
  assert.equal(seen[0].headers.Authorization, 'Bearer secret-token')
  assert.equal(seen[1].headers.Authorization, undefined, 'Authorization stripped on cross-origin hop')
  assert.equal(seen[1].headers.Accept, 'application/json')

  await assert.rejects(
    performExtensionFetch('https://stream.example.test/huge', {}, {
      lookupImpl: async () => [{ address: '93.184.216.34' }],
      fetchImpl: async () => {
        const chunk = new Uint8Array(1024 * 1024)
        let sent = 0
        const stream = new ReadableStream({
          pull (controller) {
            if (sent++ < 17) controller.enqueue(chunk)
            else controller.close()
          }
        })
        return new Response(stream, { status: 200 })
      }
    }),
    /exceeds maximum allowed size/i
  )
})

console.log(`extensionFetch.selftest: ${passed}/${passed} passed`)
