// Who the host of a Watch Together lobby is (lobbyHost.js; owner 2026-11-12, R150 and R155). Made-up members in one process,
// each with a real key, joined by made-up connections; one of them attacks. Real signatures throughout (the browser's own
// crypto, which Node has too); the clock is the test's.
// Run: node --experimental-default-type=module common/modules/lobbyHost.selftest.mjs
import assert from 'node:assert/strict'
import { makeMemberKey, makeLobbyHost, lobbyCodeFor, creatorOf, chainHosts, chainWins, signedBy, HOST_GONE_MS } from './lobbyHost.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

/** A lobby in one process: members, the connections between them, the messages on their way, and a clock. */
async function world () {
  let time = 1_000_000
  const pending = []
  const members = new Map()
  const creatorKey = await makeMemberKey()
  const code = lobbyCodeFor('0123456789abcdef', creatorKey.id)
  /** @param {string} name @param {any} [key] */
  const join = async (name, key) => {
    key ||= name === 'host' ? creatorKey : await makeMemberKey()
    const member = { name, key, hosts: [], picks: [], lists: [], links: new Map() }
    member.lobby = makeLobbyHost({
      code,
      key,
      now: () => time,
      send: (peer, message) => pending.push({ to: peer.other, from: peer.back, message: JSON.parse(JSON.stringify(message)) }),
      onHost: (host) => member.hosts.push(host),
      onPick: (pick) => member.picks.push(pick),
      onMembers: (ids) => member.lists.push(ids)
    })
    members.set(name, member)
    if (name === 'host') await member.lobby.start()
    return member
  }
  /** Deliver everything on its way, and whatever that sets off. */
  const settle = async () => {
    for (let round = 0; round < 200; round++) {
      for (const member of members.values()) await member.lobby.settled()
      if (!pending.length) return
      for (const { to, from, message } of pending.splice(0)) if (to.links.has(from.peerOf)) to.lobby.receive(from, message)
    }
    throw new Error('the lobby never settled')
  }
  /** A connection between two members (each side's own handle for it). */
  const connect = async (a, b) => {
    const ab = { peerOf: b.name, other: b }
    const ba = { peerOf: a.name, other: a }
    ab.back = ba
    ba.back = ab
    a.links.set(b.name, ab)
    b.links.set(a.name, ba)
    a.lobby.connected(ab)
    b.lobby.connected(ba)
    await settle()
  }
  const disconnect = async (a, b) => {
    const ab = a.links.get(b.name)
    const ba = b.links.get(a.name)
    a.links.delete(b.name)
    b.links.delete(a.name)
    if (ab) a.lobby.disconnected(ab)
    if (ba) b.lobby.disconnected(ba)
    await settle()
  }
  /** Everybody connected to everybody. */
  const mesh = async (...list) => { for (const a of list) for (const b of list) if (a.name < b.name && !a.links.has(b.name)) await connect(a, b) }
  const tick = async (...list) => { for (const member of list) await member.lobby.tick(); await settle() }
  /** A member is gone from one moment to the next (a crash, a cut line): it says and signs nothing more, and every connection to it closes. */
  const kill = async (member) => {
    members.delete(member.name)
    for (let at = pending.length - 1; at >= 0; at--) if (pending[at].to === member || pending[at].from.other === member) pending.splice(at, 1)
    for (const other of members.values()) {
      const link = other.links.get(member.name)
      other.links.delete(member.name)
      if (link) other.lobby.disconnected(link)
    }
    await settle()
  }
  return { code, join, connect, disconnect, mesh, settle, tick, kill, members, wait: (ms) => { time += ms }, creatorKey, inject: (to, from, message) => to.lobby.receive(to.links.get(from.name), message) }
}
const hostOf = async (member) => member.lobby.hostId()

await ok('the creator is the host, the code carries its key, and those who join learn it from the chain they are handed', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  assert.equal(creatorOf(w.code), host.key.id)
  assert.equal(w.code.length, 48)
  assert.match(w.code, /^[0-9a-f]+$/, 'letters and digits, as the invite link allows')
  assert.equal(host.lobby.isHost, true)
  assert.equal(await hostOf(b), null, 'a newcomer knows no host before anyone told it')
  await w.mesh(host, b, c)
  for (const member of [host, b, c]) assert.equal(await hostOf(member), host.key.id, member.name)
  assert.deepEqual([b.lobby.isHost, c.lobby.isHost], [false, false])
  assert.deepEqual(b.hosts, [{ id: host.key.id, mine: false, term: 1, why: 'start' }])
  // The host's list is the order they joined in, as ids.
  assert.deepEqual(c.lists.at(-1), [host.key.id, b.key.id, c.key.id])
  assert.equal(creatorOf('0123456789abcdef'), '', 'an invite from an older version carries no creator')
})

await ok('the host names a download: every member gets it, also one with no connection to the host; nobody else can name one', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const far = await w.join('far')
  await w.connect(host, b)
  await w.connect(b, far) // `far` reaches the host only through b
  assert.equal(await hostOf(far), host.key.id)
  assert.equal(await host.lobby.pick('magnet:?xt=urn:btih:' + 'a'.repeat(40)), true)
  await w.settle()
  for (const member of [b, far]) assert.deepEqual(member.picks, [{ magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), hostId: host.key.id, term: 1, seq: 1 }], member.name)
  assert.equal(await b.lobby.pick('magnet:?xt=urn:btih:' + 'b'.repeat(40)), false, 'a member is not the host: nothing is signed or sent')
  await w.settle()
  assert.equal(far.picks.length, 1)
})

await ok('an attacker in the lobby: host by saying so, a download of its own, a copied id, a replayed download: nothing changes', async () => {
  const w = await world()
  const host = await w.join('host')
  const victim = await w.join('victim')
  const evil = await w.join('evil')
  await w.mesh(host, victim, evil)
  await host.lobby.pick('magnet:?xt=urn:btih:' + '1'.repeat(40))
  await w.settle()
  await host.lobby.pick('magnet:?xt=urn:btih:' + '2'.repeat(40))
  await w.settle()
  assert.equal(victim.picks.length, 2)
  const before = JSON.stringify([victim.hosts, victim.picks])
  const say = async (message) => { await w.inject(victim, evil, message); await w.settle() }
  // "I am the host": a chain that starts at the attacker's own key (it is not the key in the code).
  await say({ kind: 'state', chain: { creator: evil.key.publicKey, links: [] }, list: null, pick: null })
  // A hand-over to itself that the host never signed (signed by the attacker instead).
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [{ kind: 'handover', term: 1, to: evil.key.publicKey, sig: await evil.key.sign(`shiru-lobby|handover|${w.code}|1|${evil.key.publicKey}`) }] }, list: null, pick: null })
  // A download under the real chain, signed by the attacker; and with no signature at all.
  const fake = { kind: 'pick', term: 1, seq: 9, magnet: 'magnet:?xt=urn:btih:' + 'e'.repeat(40) }
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: { ...fake, sig: await evil.key.sign(`shiru-lobby|pick|${w.code}|1|9|${JSON.stringify(fake.magnet)}`) } })
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: fake })
  // The host's own earlier download, sent again (a real signature, an old number).
  const old = { kind: 'pick', term: 1, seq: 1, magnet: 'magnet:?xt=urn:btih:' + '1'.repeat(40) }
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: { ...old, sig: await host.key.sign(`shiru-lobby|pick|${w.code}|1|1|${JSON.stringify(old.magnet)}`) } })
  // Rubbish.
  for (const message of [null, 7, 'state', {}, { kind: 'state' }, { kind: 'state', chain: { creator: 'x', links: 'y' } }, { kind: 'state', chain: { creator: host.key.publicKey, links: [null] } }, { kind: 'proof' }, { kind: 'hello', key: 5 }]) await say(message)
  assert.equal(JSON.stringify([victim.hosts, victim.picks]), before, 'the victim\'s host and downloads are what they were')
  assert.equal(await hostOf(victim), host.key.id)

  // A copied id: a newcomer that says hello with the HOST's key cannot prove it holds it, and stays nobody.
  const copy = await w.join('copy')
  const mine = { peerOf: 'copy', other: copy }
  const theirs = { peerOf: 'victim', other: victim, back: mine }
  mine.back = theirs
  victim.links.set('copy', mine)
  copy.links.set('victim', theirs)
  victim.lobby.connected(mine)
  await w.settle()
  await victim.lobby.receive(mine, { kind: 'hello', key: host.key.publicKey, nonce: 'n' })
  await victim.lobby.receive(mine, { kind: 'proof', sig: await copy.key.sign('anything') })
  // ... nor with the victim's own key, handing the victim's own proof back to it.
  await victim.lobby.receive(mine, { kind: 'hello', key: victim.key.publicKey, nonce: 'n' })
  await w.settle()
  assert.equal(victim.lobby.idOf(mine), null, 'never proven')
  await victim.lobby.receive(mine, { kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: null })
  assert.equal(JSON.stringify([victim.hosts, victim.picks]), before)
})

await ok('the host hands the role on: the named member is the host for everyone, and the old host can name nothing more', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  await w.mesh(host, b, c)
  assert.equal(await b.lobby.handOver(c.key.id), false, 'only the host can')
  assert.equal(await host.lobby.handOver('0'.repeat(32)), false, 'only to a member on its list')
  assert.equal(await host.lobby.handOver(c.key.id), true)
  await w.settle()
  for (const member of [host, b, c]) assert.equal(await hostOf(member), c.key.id, member.name)
  assert.deepEqual([host.lobby.isHost, c.lobby.isHost], [false, true])
  assert.deepEqual(b.hosts.at(-1), { id: c.key.id, mine: false, term: 2, why: 'handover' })
  assert.deepEqual(b.lists.at(-1), [host.key.id, b.key.id, c.key.id], 'the order they joined in is kept')
  assert.equal(await host.lobby.pick('magnet:?xt=urn:btih:' + 'f'.repeat(40)), false)
  await c.lobby.pick('magnet:?xt=urn:btih:' + 'c'.repeat(40))
  await w.settle()
  assert.deepEqual(b.picks.at(-1), { magnet: 'magnet:?xt=urn:btih:' + 'c'.repeat(40), hostId: c.key.id, term: 2, seq: 1 })
  // The old host's download from its own term, sent again: not this term's.
  const stale = { kind: 'pick', term: 1, seq: 5, magnet: 'magnet:?xt=urn:btih:' + 'd'.repeat(40) }
  await w.inject(b, host, { kind: 'state', chain: null, list: null, pick: { ...stale, sig: await host.key.sign(`shiru-lobby|pick|${w.code}|1|5|${JSON.stringify(stale.magnet)}`) } })
  await w.settle()
  assert.equal(b.picks.length, 1)
})

await ok('the host leaves the lobby: the role passes to the next person in the order they joined', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  await w.mesh(host, b, c)
  await host.lobby.leaving()
  await w.settle()
  await w.disconnect(host, b)
  await w.disconnect(host, c)
  for (const member of [b, c]) assert.equal(await hostOf(member), b.key.id, member.name)
  assert.deepEqual(c.hosts.at(-1), { id: b.key.id, mine: false, term: 2, why: 'handover' })
  assert.deepEqual(c.lists.at(-1), [b.key.id, c.key.id])
  // And again: b leaves, c is the last one and the host.
  await b.lobby.leaving()
  await w.settle()
  await w.disconnect(b, c)
  assert.equal(c.lobby.isHost, true)
})

await ok('the host vanishes without a word: after the wait the next person in line takes over, and only that one', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  const d = await w.join('d')
  await w.mesh(host, b, c, d)
  await w.kill(host)
  await w.tick(b, c, d)
  for (const member of [b, c, d]) assert.equal(await hostOf(member), host.key.id, `${member.name}: nothing yet`)
  w.wait(HOST_GONE_MS - 1)
  await w.tick(d, c, b)
  assert.equal(await hostOf(b), host.key.id, 'a moment too early')
  w.wait(2)
  // The later ones look first: they do not take over while someone earlier in line is in reach.
  await w.tick(d, c)
  for (const member of [c, d]) assert.equal(await hostOf(member), host.key.id, member.name)
  await w.tick(b)
  for (const member of [b, c, d]) assert.equal(await hostOf(member), b.key.id, member.name)
  assert.deepEqual(d.hosts.at(-1), { id: b.key.id, mine: false, term: 2, why: 'takeover' })
  assert.deepEqual(d.lists.at(-1), [b.key.id, c.key.id, d.key.id])
  await b.lobby.pick('magnet:?xt=urn:btih:' + 'b'.repeat(40))
  await w.settle()
  assert.equal(d.picks.at(-1).hostId, b.key.id)
})

await ok('a take-over while the host is there: members who see the host ignore it, the host answers it, and that member is off the list', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const evil = await w.join('evil')
  await w.mesh(host, b, evil)
  // The attacker is on the host's list (it joined), and signs a take-over as if the host had gone.
  const list = (await latestList(w, host))
  const link = { kind: 'takeover', term: 1, list, by: evil.key.publicKey }
  const chain = { creator: host.key.publicKey, links: [{ ...link, sig: await evil.key.sign(`shiru-lobby|takeover|${w.code}|1|${list.seq}|${list.sig}|${evil.key.publicKey}`) }] }
  assert.ok(await chainHosts(w.code, chain), 'the take-over itself is well signed: only the moment is wrong')
  await w.inject(b, evil, { kind: 'state', chain, list: null, pick: null })
  await w.settle()
  assert.equal(await hostOf(b), host.key.id, 'b can see the host: not followed')
  // Even long after: b still sees the host.
  w.wait(HOST_GONE_MS * 3)
  await w.tick(b)
  assert.equal(await hostOf(b), host.key.id)
  // It reaches the host: the host answers with a hand-over to itself, which stands above any take-over, and drops the member.
  await w.inject(host, evil, { kind: 'state', chain, list: null, pick: null })
  await w.settle()
  for (const member of [host, b, evil]) assert.equal(await hostOf(member), host.key.id, member.name)
  assert.deepEqual(b.hosts.at(-1), { id: host.key.id, mine: false, term: 2, why: 'handover' })
  assert.deepEqual(b.lists.at(-1), [host.key.id, b.key.id], 'the member that cried wolf is not on the list any more')
  // So it cannot sign a take-over for the new term: it is on no list of that term.
})

await ok('a false take-over is believed only by a member that cannot reach the host, and only until it can', async () => {
  const w = await world()
  const host = await w.join('host')
  const evil = await w.join('evil')
  const lost = await w.join('lost')
  await w.mesh(host, evil, lost)
  await w.disconnect(host, lost) // `lost` now reaches the lobby only through the attacker
  const list = await latestList(w, evil)
  const link = { kind: 'takeover', term: 1, list, by: evil.key.publicKey }
  const chain = { creator: host.key.publicKey, links: [{ ...link, sig: await evil.key.sign(`shiru-lobby|takeover|${w.code}|1|${list.seq}|${list.sig}|${evil.key.publicKey}`) }] }
  await w.inject(lost, evil, { kind: 'state', chain, list: null, pick: null })
  await w.settle()
  assert.equal(await hostOf(lost), host.key.id, 'not at once: the host has only just gone out of reach')
  w.wait(HOST_GONE_MS + 1)
  await w.tick(lost)
  assert.equal(await hostOf(lost), evil.key.id, 'after the wait, with nobody earlier in reach, it follows')
  assert.deepEqual(lost.hosts.at(-1), { id: evil.key.id, mine: false, term: 2, why: 'takeover' }, 'and is told the host changed (the viewer is asked again)')
  // The connection to the real host comes back: its word stands above the take-over.
  await w.connect(host, lost)
  assert.equal(await hostOf(lost), host.key.id)
  assert.deepEqual(lost.hosts.at(-1), { id: host.key.id, mine: false, term: 2, why: 'handover' })
})

await ok('two members take over at once (they could not see each other): the earlier in line wins everywhere', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  const d = await w.join('d')
  await w.mesh(host, b, c, d)
  await w.disconnect(b, c)
  await w.kill(host)
  await w.disconnect(c, d) // c is alone for a moment
  w.wait(HOST_GONE_MS + 1)
  await w.tick(c)
  assert.equal(c.lobby.isHost, true, 'c sees nobody earlier and takes over')
  await w.tick(b)
  assert.equal(b.lobby.isHost, true)
  assert.equal(await hostOf(d), b.key.id)
  await w.connect(b, c)
  await w.connect(c, d)
  for (const member of [b, c, d]) assert.equal(await hostOf(member), b.key.id, member.name)
  assert.equal(c.lobby.isHost, false)
  // The rule itself.
  const listOf = async (member) => latestList(w, member)
  assert.equal(typeof chainWins, 'function')
  assert.ok((await listOf(d)).members.length >= 2)
})

await ok('a newcomer is handed a made-up chain: it checks it back to its invite link', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  await w.mesh(host, b)
  const stranger = await makeMemberKey()
  // No chain passes that does not start at the key in the code, or whose links the right key did not sign.
  assert.equal(await chainHosts(w.code, { creator: stranger.publicKey, links: [] }), null)
  assert.equal(await chainHosts(w.code, { creator: host.key.publicKey, links: [{ kind: 'handover', term: 1, to: stranger.publicKey, sig: await stranger.sign('x') }] }), null)
  assert.equal(await chainHosts(w.code, { creator: host.key.publicKey, links: [{ kind: 'handover', term: 2, to: stranger.publicKey, sig: await host.key.sign(`shiru-lobby|handover|${w.code}|2|${stranger.publicKey}`) }] }), null, 'a link for the wrong term')
  // A take-over by someone the host never listed.
  const list = await latestList(w, b)
  const link = { kind: 'takeover', term: 1, list, by: stranger.publicKey }
  assert.equal(await chainHosts(w.code, { creator: host.key.publicKey, links: [{ ...link, sig: await stranger.sign(`shiru-lobby|takeover|${w.code}|1|${list.seq}|${list.sig}|${stranger.publicKey}`) }] }), null)
  // The same lobby's chain under another lobby's code.
  assert.equal(await chainHosts('f'.repeat(48), { creator: host.key.publicKey, links: [] }), null)
  assert.deepEqual(await chainHosts(w.code, { creator: host.key.publicKey, links: [] }), [host.key.publicKey])
  assert.equal(await signedBy('not a key', 'x', 'y'), false)
})

/** The latest list a member holds, as the signed record (asked of the member the way another member would be told). */
async function latestList (w, member) {
  let seen = null
  const probe = await w.join(`probe${w.members.size}`)
  const original = probe.lobby.receive
  probe.lobby.receive = (peer, message) => { if (message?.kind === 'state' && message.list) seen = message.list; return original(peer, message) }
  await w.connect(member, probe)
  await w.disconnect(member, probe)
  w.members.delete(probe.name)
  return seen
}

console.log(`lobbyHost selftest: ${passed} passed`)
process.exit(0)
