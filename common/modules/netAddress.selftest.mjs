import assert from 'node:assert/strict'
import { readAddress, hostKind, hostOfUrl, isHomeHost, isLoopbackHost, isPublicAddress, isPublicDestination, isPublicHost } from './netAddress.js'
import { isPublicInternetHost } from './publicHost.js'

const KINDS = {
  loopback: ['127.0.0.1', '127.9.9.9', '::1', '0:0:0:0:0:0:0:1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', 'localhost', 'LOCALHOST.', 'app.localhost', '2130706433', '0x7f.1', '127.1'],
  unspecified: ['0.0.0.0', '0.1.2.3', '::', '0'],
  'link-local': ['169.254.169.254', '::ffff:a9fe:a9fe', 'fe80::1', 'fe80::1%eth0', 'febf::1'],
  private: ['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '::ffff:c0a8:101', 'fc00::1', 'fd12::1', 'nas', 'nas.local', 'pc.fritz.box', 'x.home.arpa', 'x.corp'],
  tailscale: ['100.64.0.1', '100.127.255.255', '::ffff:6440:1', 'pc.tail1.ts.net'],
  reserved: ['192.0.2.1', '198.18.0.1', '203.0.113.9', '224.0.0.1', '255.255.255.255', 'ff02::1', 'fec0::1', '2001::1', '2001:db8::1', '64:ff9b:1::1', '100::1', '1.2.3.999', 'a:b', '-', 'nas-'],
  public: ['8.8.8.8', '9.255.255.255', '11.0.0.1', '100.63.0.1', '100.128.0.1', '172.15.0.1', '172.32.0.1', '192.167.1.1', '169.253.1.1', '::ffff:8.8.8.8', '2606:4700:4700::1111', '2001:4860:4860::8888', 'example.com', 'localhost.example.com', 'my-nas.example.com', '.ts.net', 'ts.net']
}
for (const [kind, hosts] of Object.entries(KINDS)) for (const host of hosts) assert.equal(hostKind(host), kind, host)
assert.deepEqual([hostKind(''), hostKind(null), hostKind('[]')], [null, null, null])

// Home: this device, the home network and Tailscale. Never an address of nobody, and never one that only carries a home address inside.
const AT_HOME = ['loopback', 'link-local', 'private', 'tailscale']
for (const [kind, hosts] of Object.entries(KINDS)) for (const host of hosts) {
  assert.equal(isHomeHost(host), AT_HOME.includes(kind), host)
  assert.equal(isPublicHost(host), kind === 'public', host)
  assert.equal(isLoopbackHost(host), kind === 'loopback', host)
}
const INSIDE = { '64:ff9b::c0a8:101': 'nat64', '2002:c0a8:101::1': '6to4', '::c0a8:101': 'old', '::ffff:0:c0a8:101': 'old', '::192.168.1.1': 'old' }
for (const [address, carrier] of Object.entries(INSIDE)) {
  assert.deepEqual(readAddress(address), { kind: 'private', carrier }, address)
  assert.deepEqual([isHomeHost(address), isPublicHost(address), isPublicAddress(address)], [false, false, false], address)
}
assert.deepEqual([readAddress('64:ff9b::808:808'), isPublicAddress('64:ff9b::808:808')], [{ kind: 'public', carrier: 'nat64' }, false])

// Where a public name led to: a network without IPv4 and a VPN app that answers every name itself carry it on to the server.
assert.deepEqual(['8.8.8.8', '64:ff9b::808:808', '198.18.0.1', '198.19.255.255'].map(isPublicDestination), Array(4).fill(true))
assert.deepEqual(['10.0.0.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '64:ff9b::c0a8:101', '2002:c0a8:101::1', '198.17.0.1.', '198.20.0.1', '192.0.2.1', 'example.com', '', null].map(isPublicDestination),
  [false, false, false, false, false, false, true, true, false, false, false, false])

// A name is no address, and what a look-up gave has to be one.
for (const text of ['example.com', '', ':::', '1:2:3', '1:2:3:4:5:6:7:8:9', '::1::', '1.2.3', '1.2.3.4.5', '::1.2.3.999', undefined]) assert.equal(readAddress(text), null, String(text))
assert.deepEqual(['8.8.8.8', '::ffff:8.8.8.8', 'example.com', '', '10.0.0.1'].map(isPublicAddress), [true, true, false, false, false])

// By its ending as well: a name that none of the internet's endings closes is somebody's own.
assert.deepEqual(['nyaa.si', 'tracker.example.co.uk', 'a.github.io', '8.8.8.8', '[2606:4700:4700::1111]'].map(isPublicInternetHost), [true, true, true, true, true])
assert.deepEqual(['my.router', 'x.svc', 'x.test', 'nas.local', '8.8.8.8.', '::ffff:8.8.8.8', 'pc.tail1.ts.net', '10.0.0.1', ''].map(isPublicInternetHost), Array(9).fill(false))

assert.deepEqual(['http://[::1]:80/x', 'https://Example.com./a', 'ftp://example.com', 'nas:80', '', null].map(hostOfUrl), ['::1', 'example.com', '', '', '', ''])
console.log('netAddress selftest passed')
