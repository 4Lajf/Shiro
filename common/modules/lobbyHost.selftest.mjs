// Who the host of a Watch Together lobby is (lobbyHost.js; owner 2026-11-12, R150 and R155). Made-up members in one process,
// each with a real key, joined by made-up connections; one of them attacks. Real signatures throughout (the browser's own
// crypto, which Node has too); the clock is the test's.
// Run: node --experimental-default-type=module common/modules/lobbyHost.selftest.mjs
import assert from 'node:assert/strict'
import { makeMemberKey, makeLobbyHost, memberId, lobbyCodeFor, creatorOf, chainHosts, chainWins, signedBy, HOST_GONE_MS, MOST_LINKS, MOST_ANSWERED_LINKS, BEAT_MS, TURN_MS } from './lobbyHost.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

/** A lobby in one process: members, the connections between them, the messages on their way, and a clock. */
async function world ({ sleptMs = Infinity } = {}) {
  let time = 1_000_000
  const pending = []
  /** Everything a member handed to a connection, in order: who, to whom, what. */
  const sent = []
  /** Members whose app runs only when the test ticks them: they ask nobody in between. */
  const asleep = new Set()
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
      // (The tests move the clock in jumps; a jump is not this member having slept, but for the one case that says so.)
      sleptMs,
      send: (peer, message) => { sent.push({ from: name, to: peer.peerOf, message: JSON.parse(JSON.stringify(message)) }); pending.push({ to: peer.other, from: peer.back, message: JSON.parse(JSON.stringify(message)) }) },
      onHost: (host) => member.hosts.push(host),
      onPick: (pick) => member.picks.push(pick),
      onMembers: (ids) => member.lists.push(ids)
    })
    members.set(name, member)
    if (name === 'host') await member.lobby.start()
    return member
  }
  /**
   * A member the test speaks as: it joins like anyone (its own key, the hello, the proof) and then says only what the test
   * tells it to. What it is sent is kept in `got`.
   */
  const puppet = async (name, key) => {
    key ||= await makeMemberKey()
    const member = { name, key, links: new Map(), got: [], hosts: [], picks: [], lists: [] }
    let line = Promise.resolve()
    /** What it knows of the member at the far end of each connection, to answer it. */
    const far = new Map()
    member.lobby = {
      connected: (peer) => pending.push({ to: peer.other, from: peer.back, message: { kind: 'hello', key: key.publicKey, nonce: 'c0'.repeat(16) } }),
      disconnected: () => {},
      tick: async () => {},
      settled: () => line,
      receive: (peer, message) => {
        member.got.push(message)
        if (message.kind === 'hello') {
          line = line.then(async () => {
            const sig = await key.sign(`shiro-lobby|proof|${code}|${key.id}|${await memberId(message.key)}|${message.nonce}`)
            far.set(peer, { id: await memberId(message.key), nonce: message.nonce, sent: 0 })
            pending.push({ to: peer.other, from: peer.back, message: { kind: 'proof', sig } })
          })
        } else if (message.kind === 'ask' && !member.silent) {
          // It answers "are you there" the way a member does: a signed "still here" carrying the number.
          line = line.then(async () => {
            const to = far.get(peer)
            if (!to) return
            const seq = ++to.sent
            const sig = await key.sign(['shiro-lobby', 'said', code, key.id, to.id, to.nonce, seq, 'here', JSON.stringify(message.n)].join('|'))
            pending.push({ to: peer.other, from: peer.back, message: { kind: 'said', what: 'here', words: message.n, seq, sig } })
          })
        }
        return line
      }
    }
    /** Say something to a member it is connected to. */
    member.say = async (to, message) => { await to.lobby.receive(to.links.get(name), JSON.parse(JSON.stringify(message))); await settle() }
    /** The latest state a member told it. */
    member.told = () => member.got.findLast((message) => message.kind === 'state')
    /** A take-over of `term` signed by this member, on the chain and list it was last told. */
    member.takeOver = async (told = member.told()) => {
      const link = { kind: 'takeover', term: told.list.term, list: told.list, by: key.publicKey }
      const sig = await key.sign(`shiro-lobby|takeover|${code}|${link.term}|${told.list.seq}|${told.list.sig}|${key.publicKey}`)
      return { creator: told.chain.creator, links: [...told.chain.links, { ...link, sig }] }
    }
    /** A list and a download this member signs as the host of `term`, numbered `seq`. */
    member.records = async (term, seq, magnet) => {
      const list = { kind: 'list', term, seq, members: [key.publicKey] }
      const pick = { kind: 'pick', term, seq, magnet }
      return {
        list: { ...list, sig: await key.sign(`shiro-lobby|list|${code}|${term}|${seq}|${JSON.stringify(list.members)}`) },
        pick: { ...pick, sig: await key.sign(`shiro-lobby|pick|${code}|${term}|${seq}|${JSON.stringify(magnet)}`) }
      }
    }
    members.set(name, member)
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
  /**
   * The members named look at the lobby. Whatever the test looks at, time passed for everybody: every member that is alive
   * has asked every connection whether it is there and has its answers (one a test killed or silenced is no longer among
   * `members`, and answers nobody).
   */
  const tick = async (...list) => {
    for (const member of members.values()) if (member.lobby.ask && !asleep.has(member)) await member.lobby.ask()
    await settle()
    for (const member of list) await member.lobby.tick()
    await settle()
  }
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
  /**
   * A member goes silent from one moment to the next, like `kill`, but the lines of the members named in `heldBy` to it are
   * held open by whoever carries them: those members are never told their line closed, and nothing comes over it any more.
   */
  const silence = async (member, ...heldBy) => {
    members.delete(member.name)
    for (let at = pending.length - 1; at >= 0; at--) if (pending[at].to === member || pending[at].from.other === member) pending.splice(at, 1)
    member.links.clear()
    for (const other of members.values()) {
      if (heldBy.includes(other)) continue
      const link = other.links.get(member.name)
      other.links.delete(member.name)
      if (link) other.lobby.disconnected(link)
    }
    await settle()
  }
  return { code, join, puppet, connect, disconnect, mesh, settle, tick, kill, silence, sent, asleep, members, wait: (ms) => { time += ms }, creatorKey, inject: (to, from, message) => to.lobby.receive(to.links.get(from.name), message) }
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
  assert.deepEqual(b.hosts, [{ id: host.key.id, mine: false, term: 1, why: 'start', creator: true }])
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
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [{ kind: 'handover', term: 1, to: evil.key.publicKey, sig: await evil.key.sign(`shiro-lobby|handover|${w.code}|1|${evil.key.publicKey}`) }] }, list: null, pick: null })
  // A download under the real chain, signed by the attacker; and with no signature at all.
  const fake = { kind: 'pick', term: 1, seq: 9, magnet: 'magnet:?xt=urn:btih:' + 'e'.repeat(40) }
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: { ...fake, sig: await evil.key.sign(`shiro-lobby|pick|${w.code}|1|9|${JSON.stringify(fake.magnet)}`) } })
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: fake })
  // The host's own earlier download, sent again (a real signature, an old number).
  const old = { kind: 'pick', term: 1, seq: 1, magnet: 'magnet:?xt=urn:btih:' + '1'.repeat(40) }
  await say({ kind: 'state', chain: { creator: host.key.publicKey, links: [] }, list: null, pick: { ...old, sig: await host.key.sign(`shiro-lobby|pick|${w.code}|1|1|${JSON.stringify(old.magnet)}`) } })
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
  await victim.lobby.receive(mine, { kind: 'hello', key: host.key.publicKey, nonce: 'ab'.repeat(16) })
  await victim.lobby.receive(mine, { kind: 'proof', sig: await copy.key.sign('anything') })
  // ... nor with the victim's own key, handing the victim's own proof back to it.
  await victim.lobby.receive(mine, { kind: 'hello', key: victim.key.publicKey, nonce: 'ab'.repeat(16) })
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
  assert.deepEqual(b.hosts.at(-1), { id: c.key.id, mine: false, term: 2, why: 'handover', creator: false })
  assert.deepEqual(b.lists.at(-1), [host.key.id, b.key.id, c.key.id], 'the order they joined in is kept')
  assert.equal(await host.lobby.pick('magnet:?xt=urn:btih:' + 'f'.repeat(40)), false)
  await c.lobby.pick('magnet:?xt=urn:btih:' + 'c'.repeat(40))
  await w.settle()
  assert.deepEqual(b.picks.at(-1), { magnet: 'magnet:?xt=urn:btih:' + 'c'.repeat(40), hostId: c.key.id, term: 2, seq: 1 })
  // The old host's download from its own term, sent again: not this term's.
  const stale = { kind: 'pick', term: 1, seq: 5, magnet: 'magnet:?xt=urn:btih:' + 'd'.repeat(40) }
  await w.inject(b, host, { kind: 'state', chain: null, list: null, pick: { ...stale, sig: await host.key.sign(`shiro-lobby|pick|${w.code}|1|5|${JSON.stringify(stale.magnet)}`) } })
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
  assert.deepEqual(c.hosts.at(-1), { id: b.key.id, mine: false, term: 2, why: 'left', creator: false }, 'the host\'s own signed word that it left')
  assert.deepEqual(c.lists.at(-1), [b.key.id, c.key.id])
  // And again: b leaves, c is the last one and the host.
  await b.lobby.leaving()
  await w.settle()
  await w.disconnect(b, c)
  assert.equal(c.lobby.isHost, true)
})

await ok('"left" is the host\'s own signed word: nobody can add it to a hand-over or take it out of a leave', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const spy = await w.puppet('spy')
  await w.mesh(host, b, spy)
  // The host makes b the host and stays; then b leaves, and the role goes back to the first member in line.
  await host.lobby.handOver(b.key.id)
  await w.settle()
  await b.lobby.leaving()
  await w.settle()
  const { chain } = spy.told()
  assert.deepEqual(chain.links.map((link) => [link.kind, link.left]), [['handover', undefined], ['handover', true]])
  assert.equal(host.hosts.at(-1).why, 'left')
  // Members that have just joined and hear of the lobby from the spy alone: first the chain up to the hand-over by choice
  // (the first host a member names is no change for it: 'start'), then what the test hands them.
  const [chosen, leave] = chain.links
  const told = async (name, first, then) => {
    const fresh = await w.join(name)
    await w.connect(fresh, spy)
    for (const links of [first, then]) if (links) await spy.say(fresh, { kind: 'state', chain: { creator: chain.creator, links }, list: null, pick: null })
    return fresh.hosts.map((entry) => [entry.id, entry.why])
  }
  assert.deepEqual(await told('whole-at-once', [chosen, leave]), [[host.key.id, 'start']], 'a member that joins after it all: its first host, no change')
  assert.deepEqual(await told('as-signed', [chosen], [chosen, leave]), [[b.key.id, 'start'], [host.key.id, 'left']], 'as the two hosts signed it')
  assert.deepEqual(await told('left-added', [{ ...chosen, left: true }]), [], 'with "left" added it is not what the host signed')
  const { left: _left, ...withoutLeft } = leave
  assert.deepEqual(await told('left-removed', [chosen], [chosen, withoutLeft]), [[b.key.id, 'start']], 'and with "left" taken out the leave is not what b signed: not followed')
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
  assert.deepEqual(d.hosts.at(-1), { id: b.key.id, mine: false, term: 2, why: 'takeover', creator: false })
  assert.deepEqual(d.lists.at(-1), [b.key.id, c.key.id, d.key.id])
  await b.lobby.pick('magnet:?xt=urn:btih:' + 'b'.repeat(40))
  await w.settle()
  assert.equal(d.picks.at(-1).hostId, b.key.id)
})

await ok('a member that answers "are you there" and never takes over has its turn, then the next one in line takes over (open work 5.40)', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  const d = await w.join('d')
  await w.mesh(host, b, c, d)
  await w.kill(host)
  // b answers every "are you there" (it is alive) but is never given a turn to look: it never takes over.
  w.wait(HOST_GONE_MS + 1)
  await w.tick(d, c)
  for (const member of [c, d]) assert.equal(await hostOf(member), host.key.id, `${member.name}: b's turn first`)
  w.wait(TURN_MS - 2)
  await w.tick(d, c)
  for (const member of [c, d]) assert.equal(await hostOf(member), host.key.id, `${member.name}: still b's turn`)
  w.wait(2)
  // b's turn is over: c, next in line, takes over; d (behind c, whose turn has not ended) follows it.
  await w.tick(d, c)
  await w.tick(d)
  for (const member of [c, d]) assert.equal(await hostOf(member), c.key.id, member.name)
  assert.deepEqual(d.hosts.at(-1), { id: c.key.id, mine: false, term: 2, why: 'takeover', creator: false })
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
  const chain = { creator: host.key.publicKey, links: [{ ...link, sig: await evil.key.sign(`shiro-lobby|takeover|${w.code}|1|${list.seq}|${list.sig}|${evil.key.publicKey}`) }] }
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
  assert.deepEqual(b.hosts.at(-1), { id: host.key.id, mine: false, term: 2, why: 'handover', creator: true })
  assert.deepEqual(b.lists.at(-1), [host.key.id, b.key.id], 'the member that cried wolf is not on the list any more')
  // So it cannot sign a take-over for the new term: it is on no list of that term.
})

await ok('a false take-over is believed only by a member that cannot reach the host, and only until it can', async () => {
  const w = await world()
  const host = await w.join('host')
  const evil = await w.puppet('evil')
  const lost = await w.join('lost')
  await w.connect(host, evil)
  await w.mesh(host, lost)
  await w.connect(evil, lost)
  await w.disconnect(host, lost) // `lost` now reaches the lobby only through the attacker
  const chain = await evil.takeOver()
  assert.ok(await chainHosts(w.code, chain), 'the take-over itself is well signed: only the moment is wrong')
  await evil.say(lost, { kind: 'state', chain, list: null, pick: null })
  assert.equal(await hostOf(lost), host.key.id, 'not at once: the host has only just gone out of reach')
  w.wait(HOST_GONE_MS + 1)
  await w.tick(lost)
  assert.equal(await hostOf(lost), evil.key.id, 'after the wait, with nobody earlier in reach, it follows')
  assert.deepEqual(lost.hosts.at(-1), { id: evil.key.id, mine: false, term: 2, why: 'takeover', creator: false }, 'and is told the host changed (the viewer is asked again)')
  // The false host's own list and download, numbered as high as numbers go.
  const BAD = 'magnet:?xt=urn:btih:' + 'e'.repeat(40)
  await evil.say(lost, { kind: 'state', chain, ...await evil.records(2, 999_999_999, BAD) })
  assert.deepEqual(lost.picks.map((pick) => [pick.magnet, pick.hostId]), [[BAD, evil.key.id]])
  // The connection to the real host comes back: its word stands above the take-over.
  await w.connect(host, lost)
  assert.equal(await hostOf(lost), host.key.id)
  assert.deepEqual(lost.hosts.at(-1), { id: host.key.id, mine: false, term: 2, why: 'handover', creator: true })
  // And what the false host numbered is gone with it: the real host's next downloads, numbered from 1 again, arrive.
  const GOOD = 'magnet:?xt=urn:btih:' + 'a'.repeat(40)
  await host.lobby.pick(GOOD)
  await w.settle()
  assert.deepEqual(lost.picks.at(-1), { magnet: GOOD, hostId: host.key.id, term: 2, seq: 1 })
  assert.deepEqual(lost.lists.at(-1), [host.key.id, lost.key.id], 'the list is the real host\'s again, without the member that cried wolf')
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
  assert.equal(await chainHosts(w.code, { creator: host.key.publicKey, links: [{ kind: 'handover', term: 2, to: stranger.publicKey, sig: await host.key.sign(`shiro-lobby|handover|${w.code}|2|${stranger.publicKey}`) }] }), null, 'a link for the wrong term')
  // A take-over by someone the host never listed.
  const list = await latestList(w, b)
  const link = { kind: 'takeover', term: 1, list, by: stranger.publicKey }
  assert.equal(await chainHosts(w.code, { creator: host.key.publicKey, links: [{ ...link, sig: await stranger.sign(`shiro-lobby|takeover|${w.code}|1|${list.seq}|${list.sig}|${stranger.publicKey}`) }] }), null)
  // The same lobby's chain under another lobby's code.
  assert.equal(await chainHosts('f'.repeat(48), { creator: host.key.publicKey, links: [] }), null)
  assert.deepEqual(await chainHosts(w.code, { creator: host.key.publicKey, links: [] }), [host.key.publicKey])
  assert.equal(await signedBy('not a key', 'x', 'y'), false)
})

await ok('a member that has just joined and is told a take-over first: no host is named, nothing is taken, until it has seen for itself', async () => {
  const w = await world()
  const host = await w.join('host')
  const evil = await w.puppet('evil')
  await w.connect(host, evil)
  // The attacker is on the host's list, so its take-over checks out against the invite link. The host is in the lobby.
  const chain = await evil.takeOver()
  assert.ok(await chainHosts(w.code, chain))
  const BAD = 'magnet:?xt=urn:btih:' + 'e'.repeat(40)
  const said = { kind: 'state', chain, ...await evil.records(2, 1, BAD) }
  const fresh = await w.join('fresh')
  await w.connect(evil, fresh)
  await evil.say(fresh, said)
  assert.equal(await hostOf(fresh), null, 'no host yet')
  assert.deepEqual([fresh.hosts, fresh.picks, fresh.lists], [[], [], []], 'nothing is named, nothing offered')
  w.wait(HOST_GONE_MS - 1)
  await w.tick(fresh)
  assert.equal(await hostOf(fresh), null, 'still none a moment before the wait is over')
  assert.deepEqual([fresh.hosts, fresh.picks], [[], []])
  // It reaches the real host: that is its host, the take-over is handed to the host, and the host's answer stands.
  await w.connect(host, fresh)
  assert.equal(await hostOf(fresh), host.key.id)
  assert.deepEqual(fresh.hosts[0], { id: host.key.id, mine: false, term: 1, why: 'start', creator: true })
  assert.deepEqual(fresh.hosts.at(-1), { id: host.key.id, mine: false, term: 2, why: 'handover', creator: true }, 'the host answered the take-over it was handed')
  assert.deepEqual(fresh.picks, [], 'the false host\'s download was never offered')
  w.wait(HOST_GONE_MS * 3)
  await w.tick(fresh)
  assert.equal(await hostOf(fresh), host.key.id)
  const GOOD = 'magnet:?xt=urn:btih:' + 'a'.repeat(40)
  await host.lobby.pick(GOOD)
  await w.settle()
  assert.deepEqual(fresh.picks.map((pick) => [pick.magnet, pick.hostId]), [[GOOD, host.key.id]])
})

await ok('a member that joins after the host really went: once it has waited the wait itself, the one who took over is its host, with the list and download it was told', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  await w.mesh(host, b)
  await w.kill(host)
  w.wait(HOST_GONE_MS + 1)
  await w.tick(b)
  assert.equal(b.lobby.isHost, true)
  const NOW = 'magnet:?xt=urn:btih:' + 'b'.repeat(40)
  await b.lobby.pick(NOW)
  const fresh = await w.join('fresh')
  await w.connect(b, fresh)
  assert.equal(await hostOf(fresh), null, 'it has watched nobody yet')
  assert.deepEqual([fresh.hosts, fresh.picks], [[], []])
  w.wait(HOST_GONE_MS + 1)
  await w.tick(fresh)
  assert.equal(await hostOf(fresh), b.key.id)
  assert.deepEqual(fresh.hosts, [{ id: b.key.id, mine: false, term: 2, why: 'start', creator: false }], 'named once, as its first host (no change for a member that was not there), and as not the lobby\'s creator')
  assert.deepEqual(fresh.picks.map((pick) => [pick.magnet, pick.hostId]), [[NOW, b.key.id]], 'what the lobby watches reaches it then')
  assert.deepEqual(fresh.lists.at(-1), [b.key.id, fresh.key.id])
})

await ok('a member that reaches the host hands a take-over it is told to the host; the answer reaches a member that cannot', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const far = await w.join('far')
  const evil = await w.puppet('evil')
  await w.mesh(host, b)
  await w.connect(b, far) // `far` reaches the lobby through b only
  await w.connect(host, evil)
  await w.connect(b, evil)
  const chain = await evil.takeOver()
  await evil.say(b, { kind: 'state', chain, list: null, pick: null })
  assert.equal(host.lobby.term, 2, 'the host heard of it through b and answered')
  for (const member of [host, b, far]) assert.equal(await hostOf(member), host.key.id, member.name)
  assert.deepEqual(far.hosts.at(-1), { id: host.key.id, mine: false, term: 2, why: 'handover', creator: true })
  assert.ok(!far.lists.at(-1).includes(evil.key.id), 'and the member that cried wolf is off the list everywhere')
  // Told the same take-over again, b does not trouble the host a second time.
  await evil.say(b, { kind: 'state', chain, list: null, pick: null })
  assert.equal(host.lobby.term, 2)
})

await ok('a hand-over and then a take-over in one chain: the hand-over is followed, the take-over waits like any other', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const v = await w.join('v')
  const evil = await w.puppet('evil')
  await w.mesh(host, b, v)
  await w.connect(host, evil)
  await w.connect(b, evil)
  await w.connect(v, evil)
  await w.disconnect(v, host)
  await w.disconnect(v, b) // v hears only the attacker for a moment
  assert.equal(await host.lobby.handOver(b.key.id), true)
  await w.settle()
  assert.equal(b.lobby.isHost, true)
  // The true hand-over, and on top of it the attacker's take-over of the new host's term (it is on that host's list).
  const chain = await evil.takeOver()
  assert.equal(chain.links.length, 2)
  assert.ok(await chainHosts(w.code, chain))
  await evil.say(v, { kind: 'state', chain, list: null, pick: null })
  assert.equal(await hostOf(v), b.key.id, 'the host\'s own hand-over is followed, the take-over is not')
  assert.equal(v.hosts.at(-1).why, 'handover')
  await w.connect(v, b)
  w.wait(HOST_GONE_MS * 2)
  await w.tick(v)
  for (const member of [host, b, v]) assert.equal(await hostOf(member), b.key.id, member.name)
})

await ok('a key has one spelling: the host\'s own key written another way is nobody', async () => {
  const w = await world()
  const host = await w.join('host')
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const text = host.key.publicKey
  const at = letters.indexOf(text[86])
  const respelled = text.slice(0, 86) + letters[(at & ~3) | ((at + 1) & 3)] + '='
  assert.notEqual(respelled, text)
  assert.deepEqual(Buffer.from(respelled, 'base64'), Buffer.from(text, 'base64'), 'the same bytes')
  // A connection that says hello with it, and hands the host's own proof back.
  const mirror = await w.puppet('mirror', { ...host.key, publicKey: respelled })
  await w.connect(host, mirror)
  const proof = mirror.got.find((message) => message.kind === 'proof')
  if (proof) await mirror.say(host, proof)
  assert.equal(host.lobby.idOf(host.links.get('mirror')), null, 'not a member')
  assert.equal(await chainHosts(w.code, { creator: respelled, links: [] }), null)
  assert.equal(await signedBy(respelled, 'x', await host.key.sign('x')), false)
  assert.equal(await signedBy(text, 'x', await host.key.sign('x')), true)
})

await ok('members that join only to sign take-overs cannot use up the chain: the host can still hand the role on', async () => {
  const w = await world()
  const host = await w.join('host')
  for (let round = 0; round < MOST_LINKS + 5; round++) {
    const evil = await w.puppet(`evil${round}`)
    await w.connect(host, evil)
    await evil.say(host, { kind: 'state', chain: await evil.takeOver(), list: null, pick: null })
    await w.disconnect(host, evil)
    w.members.delete(evil.name)
    assert.equal(host.lobby.isHost, true, `round ${round}`)
  }
  assert.equal(host.lobby.term, MOST_ANSWERED_LINKS + 1, 'it answered as long as answers leave room for a hand-over it means')
  const friend = await w.join('friend')
  await w.mesh(host, friend)
  assert.equal(await host.lobby.handOver(friend.key.id), true)
  await w.settle()
  assert.equal(friend.lobby.isHost, true)
  assert.equal(await hostOf(host), friend.key.id)
})

await ok('the proof of a key counts for one connection: a member on two connections proves it on each, is listed once, and stays while one is left', async () => {
  const creatorKey = await makeMemberKey()
  const memberKey = await makeMemberKey()
  const code = lobbyCodeFor('0123456789abcdef', creatorKey.id)
  const queue = []
  const sent = []
  const provenAt = { host: [], member: [] }
  const saidTo = { host: [], member: [] }
  const lists = {}
  const make = (name, key) => makeLobbyHost({
    code,
    key,
    send: (peer, message) => { const copy = JSON.parse(JSON.stringify(message)); sent.push({ on: peer.name, message: copy }); queue.push({ to: peer.far, message: copy }) },
    onProven: (peer, id) => provenAt[name].push([peer.name, id]),
    onSaid: (peer, id, what, words) => saidTo[name].push([peer.name, id, what, words]),
    onMembers: (ids) => { lists[name] = ids }
  })
  const host = make('host', creatorKey)
  const member = make('member', memberKey)
  await host.start()
  /** A connection: the host's handle for it and the member's. */
  const wire = (n) => { const h = { name: 'h' + n, owner: host }; const m = { name: 'm' + n, owner: member }; h.far = m; m.far = h; return [h, m] }
  const pump = async () => {
    for (let round = 0; round < 100; round++) {
      await host.settled(); await member.settled()
      if (!queue.length) return
      for (const { to, message } of queue.splice(0)) to.owner.receive(to, message)
    }
    throw new Error('never settled')
  }
  const [h1, m1] = wire(1)
  const [h2, m2] = wire(2)
  host.connected(h1); member.connected(m1)
  await pump()
  assert.deepEqual(provenAt.host, [['h1', memberKey.id]])
  assert.equal(host.idOf(h2), null, 'the second connection has proved nothing yet')
  host.connected(h2); member.connected(m2)
  await pump()
  assert.deepEqual(provenAt.host, [['h1', memberKey.id], ['h2', memberKey.id]], 'each connection proves the key by itself')
  assert.deepEqual(provenAt.member, [['m1', creatorKey.id], ['m2', creatorKey.id]])
  assert.deepEqual(host.connectionsOf(memberKey.id), [h1, h2])
  assert.deepEqual([host.connectionsOf(creatorKey.id), host.connectionsOf('0'.repeat(32)), member.connectionsOf(creatorKey.id)], [[], [], [m1, m2]], 'the connections of that member, and of nobody else')
  assert.deepEqual(lists.host, [creatorKey.id, memberKey.id], 'one member, listed once')
  assert.equal(await member.hostId(), creatorKey.id)
  // A line a member says is signed for one connection and numbered: taken once, there, as written; from nobody otherwise.
  assert.equal(await host.say(h1, 'message', 'Starting.'), true)
  await pump()
  assert.deepEqual(saidTo.member, [['m1', creatorKey.id, 'message', 'Starting.']], 'the member takes it as the host\'s own word')
  const line = sent.findLast((entry) => entry.on === 'h1' && entry.message.kind === 'said').message
  await member.receive(m1, line)
  assert.equal(saidTo.member.length, 1, 'the same line again is not taken twice')
  await member.receive(m2, line)
  assert.equal(saidTo.member.length, 1, 'nor on another connection of the same member: it was said for the first')
  await member.receive(m1, { ...line, seq: line.seq + 1 })
  await member.receive(m1, { ...line, seq: line.seq + 1, words: 'Stopping.' })
  await member.receive(m1, { ...line, seq: line.seq + 1, what: 'reject' })
  assert.equal(saidTo.member.length, 1, 'a changed number, a changed word or a changed kind is not what was signed')
  assert.equal(await host.say({ name: 'nobody' }, 'message', 'x'), false, 'nothing is said to a connection that proved nothing')
  assert.equal(await host.say(h1, 'message', 'x'.repeat(9000)), false, 'a line longer than a line may be is not said')
  await member.receive(m1, { ...line, seq: 40, words: 'y'.repeat(9000) })
  await host.say(h1, 'message', { several: ['words', 1] })
  await pump()
  assert.deepEqual(saidTo.member.slice(1), [['m1', creatorKey.id, 'message', { several: ['words', 1] }]], 'and one handed in is not taken; the next line arrives')
  // A line says who it is said to. The host's own signature under a line for ANOTHER member, with this connection's number and
  // a running number not yet taken (a member picks the number it states, so the two can be made equal), is nobody's here.
  const numberOnFirst = sent.find((entry) => entry.on === 'm1' && entry.message.kind === 'hello').message.nonce
  const otherKey = await makeMemberKey()
  const away = { reason: 'outdated_peer', peerVersion: 2, hostVersion: 3 }
  const signedFor = async (...who) => ({ kind: 'said', what: 'reject', words: away, seq: 60, sig: await creatorKey.sign(['shiro-lobby', 'said', code, creatorKey.id, ...who, numberOnFirst, 60, 'reject', JSON.stringify(away)].join('|')) })
  const taken = saidTo.member.length
  await member.receive(m1, await signedFor(otherKey.id))
  await member.receive(m1, await signedFor())
  assert.equal(saidTo.member.length, taken, 'a line the host signed for another member, or for nobody by name, is not taken')
  await member.receive(m1, await signedFor(memberKey.id))
  assert.deepEqual(saidTo.member.at(-1), ['m1', creatorKey.id, 'reject', away], 'the same line signed for this member is')
  // The member's proof for the first connection, handed in on a third one that says hello with the same key: not a proof there.
  const [h3] = wire(3)
  host.connected(h3)
  await host.settled()
  queue.length = 0
  const proofOnFirst = sent.find((entry) => entry.on === 'm1' && entry.message.kind === 'proof').message
  // A hello's fresh number is taken in one form only, the one the app makes: 32 hex letters.
  for (const number of ['n', 'again|left', 'g'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), 'a'.repeat(64), 'A'.repeat(32), 7, null]) await host.receive(h3, { kind: 'hello', key: memberKey.publicKey, nonce: number })
  assert.equal(sent.some((entry) => entry.on === 'h3' && entry.message.kind === 'proof'), false, 'a hello with any other number gets no answer')
  await host.receive(h3, { kind: 'hello', key: memberKey.publicKey, nonce: 'ab'.repeat(16) })
  assert.equal(sent.filter((entry) => entry.on === 'h3' && entry.message.kind === 'proof').length, 1, 'one in that form is answered')
  await host.receive(h3, proofOnFirst)
  assert.equal(host.idOf(h3), null, 'a proof made for one connection does not count on another')
  // On that third connection (a hello with the member's key, no proof of its own) even a line the member really signed for
  // it is not taken: a connection says nothing before it has proved its key.
  const helloOnThird = sent.find((entry) => entry.on === 'h3' && entry.message.kind === 'hello').message
  const words = 'Said too early.'
  const early = { kind: 'said', what: 'message', words, seq: 1, sig: await memberKey.sign(['shiro-lobby', 'said', code, memberKey.id, creatorKey.id, helloOnThird.nonce, 1, 'message', JSON.stringify(words)].join('|')) }
  await host.receive(h3, early)
  assert.deepEqual(saidTo.host, [], 'nothing was taken on it')
  assert.deepEqual(host.connectionsOf(memberKey.id), [h1, h2])
  queue.length = 0
  // One of the two closes: still a member. The other closes: gone from the host's list.
  await host.disconnected(h1)
  await pump()
  assert.deepEqual(host.connectionsOf(memberKey.id), [h2])
  assert.deepEqual(lists.host, [creatorKey.id, memberKey.id])
  await host.disconnected(h2)
  await pump()
  assert.deepEqual(host.connectionsOf(memberKey.id), [])
  assert.deepEqual(lists.host, [creatorKey.id])
})

// ---------- "are you there" and the signed "still here" (coordinator 2026-11-12 16:38 B; security audit 17:18, sections 9-11) ----------
await ok('a host that fell silent on a line someone holds open is out of reach: after the wait the next in line is followed, with its download', async () => {
  const w = await world()
  const host = await w.join('host')
  const next = await w.join('next') // (the test's world lists members in the order of their names)
  const v = await w.join('v')
  const x = await w.join('x')
  await w.mesh(host, next, v, x)
  // What reaches v, and what v sends: counted, and the host's answers to v can be held back (a party in between).
  const hostLink = v.links.get('host')
  const answers = []
  const held = []
  let holding = false
  const heard = v.lobby.receive
  v.lobby.receive = (peer, message) => {
    if (peer === hostLink && message?.kind === 'said' && message.what === 'here') { answers.push(message); if (holding) { held.push(message); return Promise.resolve() } }
    return heard(peer, message)
  }
  // A minute with everybody there and nothing happening: nobody takes over.
  for (let second = 0; second < 60; second++) { w.wait(1000); await w.tick(host, next, v, x) }
  for (const member of [host, next, v, x]) assert.equal(await hostOf(member), host.key.id, member.name)
  assert.equal(v.hosts.length, 1, 'no host change in a minute of nothing')
  assert.equal(answers.length, 60, 'the host answered every time v asked (the test asks once a second; the app every beat)')
  const asked = JSON.stringify({ type: 'host', payload: { kind: 'ask', n: 'ab'.repeat(16) } }).length
  const answered = JSON.stringify({ type: 'host', payload: answers.at(-1) }).length
  assert.ok(asked < 100 && answered < 300, `${asked} and ${answered} bytes as sent`)
  const beats = 60_000 / BEAT_MS
  console.log(`     measured: "are you there" is ${asked} bytes as sent, the signed "still here" ${answered}; ${beats} of each a minute each way = ${Math.round((asked + answered) * beats / 100) / 10} kB a minute sent and as much received, for each connection`)
  // The party in between now holds the host's answers back, and after ten seconds of that the host drops out with no word.
  // next and x see their lines to it close; v's stays open. The held answers are then handed to v one a second, with the
  // host's last one again, the same under later numbers, and one with no signature worth the name; and x, a member that is
  // not the host, goes on answering v as it should.
  holding = true
  for (let second = 0; second < 9; second++) { w.wait(1000); await w.tick(host, next, v, x) }
  assert.equal(await hostOf(v), host.key.id, 'nobody told v of another host yet')
  holding = false
  await w.silence(host, v)
  assert.ok(held.length >= 9, 'answers were saved up')
  const genuine = answers.at(-1)
  let followedAfter = null
  for (let second = 1; second <= 14 && followedAfter == null; second++) {
    w.wait(1000)
    const saved = held.shift()
    if (saved) await w.inject(v, host, saved)
    await w.inject(v, host, genuine)
    await w.inject(v, host, { ...genuine, seq: genuine.seq + 500 + second })
    // (the number v asked last, which the host never answered: only the signature stands between this line and "in reach")
    const unanswered = w.sent.findLast((entry) => entry.from === 'v' && entry.to === 'host' && entry.message.kind === 'ask').message.n
    await w.inject(v, host, { kind: 'said', what: 'here', words: unanswered, seq: genuine.seq + 900 + second, sig: genuine.sig })
    await w.tick(next, v, x)
    if (await hostOf(v) === next.key.id) followedAfter = second
  }
  assert.ok(followedAfter != null && followedAfter >= 8 && followedAfter <= 12, `v followed the next in line ${followedAfter} s after the host dropped out: the saved answers bought nothing`)
  assert.equal(v.hosts.at(-1).why, 'takeover')
  for (const member of [next, v, x]) assert.equal(await hostOf(member), next.key.id, member.name)
  await next.lobby.pick('magnet:?xt=urn:btih:' + 'b'.repeat(40))
  await w.settle()
  assert.equal(v.picks.at(-1)?.hostId, next.key.id, 'and is told the new host\'s download')
})

await ok('a take-over told while the host still seemed in reach is kept, and followed once this member has waited the wait itself', async () => {
  const w = await world()
  const host = await w.join('host')
  const next = await w.join('next')
  const v = await w.join('v')
  await w.mesh(host, next, v)
  w.wait(1000)
  await w.tick(host, next, v)
  // Three seconds on, v alone asks the host once more and is answered; then the host drops out and v's line to it is held
  // open. So `next` has waited the wait three seconds before v has.
  w.wait(3000)
  await v.lobby.ask()
  await w.settle()
  await w.silence(host, v)
  const seen = []
  for (let second = 1; second <= 16; second++) {
    w.wait(1000)
    await w.tick(next, v)
    seen.push([next.lobby.isHost, await hostOf(v) === next.key.id])
  }
  const tookOver = seen.findIndex(([took]) => took) + 1
  const followed = seen.findIndex(([, follows]) => follows) + 1
  assert.ok(tookOver > 0 && followed > tookOver, `the next in line took over at second ${tookOver}; v, told too early, kept it and followed at second ${followed}`)
  assert.ok(followed - tookOver >= 2 && followed - tookOver <= 4, 'about the three seconds v was behind')
  assert.equal(v.hosts.at(-1).why, 'takeover')
})

await ok('a viewer takes over after the wait when the host is silent on a held line, and when the member before it in line is too', async () => {
  // v is next in line; its line to the silent host is held open.
  {
    const w = await world()
    const host = await w.join('host')
    const v = await w.join('v')
    await w.mesh(host, v)
    w.wait(1000)
    await w.tick(host, v)
    await w.silence(host, v)
    w.wait(HOST_GONE_MS - 1000)
    await w.tick(v)
    assert.equal(v.lobby.isHost, false, 'not before the wait is over')
    w.wait(2000)
    await w.tick(v)
    assert.equal(v.lobby.isHost, true)
    assert.equal(v.hosts.at(-1).why, 'takeover')
  }
  // The host and the member next in line are both gone, and v's line to THAT member is held open (the audit's section 11):
  // a member that answers nothing is not in reach, so v, the first one that is, takes over.
  {
    const w = await world()
    const host = await w.join('host')
    const next = await w.join('next')
    const v = await w.join('v')
    await w.mesh(host, next, v)
    w.wait(1000)
    await w.tick(host, next, v)
    // (The host goes first: while it is there it would sign a list without the member it lost, and v would simply be next.)
    await w.silence(host)
    await w.silence(next, v)
    assert.deepEqual(v.lists.at(-1), [host.key.id, next.key.id, v.key.id], 'the list v holds still has that member before it')
    w.wait(HOST_GONE_MS - 2000)
    await w.tick(v)
    assert.equal(v.lobby.isHost, false, 'not before the wait is over')
    w.wait(4000)
    await w.tick(v)
    assert.equal(v.lobby.isHost, true, 'the held line to the member before it does not keep it waiting for ever')
  }
})

await ok('an answer handed on late counts from the moment its number was asked, not from when it arrives', async () => {
  const w = await world()
  const host = await w.join('host')
  const v = await w.join('v')
  await w.mesh(host, v)
  w.wait(1000)
  await w.tick(host, v)
  // v asks; the host answers; whoever carries the line keeps the answer for eight seconds, in which the host drops out.
  const hostLink = v.links.get('host')
  const kept = []
  const heard = v.lobby.receive
  v.lobby.receive = (peer, message) => (peer === hostLink && message?.kind === 'said' && message.what === 'here') ? (kept.push(message), Promise.resolve()) : heard(peer, message)
  w.wait(1000)
  await v.lobby.ask()
  await w.settle()
  assert.equal(kept.length, 1, 'the host answered, and the answer is on its way')
  v.lobby.receive = heard
  w.wait(8000)
  await w.silence(host, v)
  await w.inject(v, host, kept[0])
  await w.settle()
  // Three seconds later the number was asked eleven seconds ago. That is what counts: v, next in line, takes over.
  w.wait(3000)
  await w.tick(v)
  assert.equal(v.lobby.isHost, true, 'the answer said the host was there when it was ASKED, eleven seconds ago; arriving three seconds ago it would have bought seven more')
})

await ok('a member whose own clock jumped (the computer slept) does not take the lobby over when it wakes', async () => {
  const w = await world({ sleptMs: 5000 })
  const host = await w.join('host')
  const v = await w.join('v')
  await w.mesh(host, v)
  for (let second = 0; second < 5; second++) { w.wait(1000); await w.tick(host, v) }
  // A minute passes in which v runs nothing at all: no question asked, none of its timers. The host is there throughout.
  w.wait(60_000)
  await v.lobby.tick()
  await w.settle()
  assert.deepEqual([v.lobby.isHost, v.hosts.length, host.hosts.length], [false, 1, 1], 'it does not judge the host by a minute it was not there for: no take-over was made or answered')
  for (let second = 0; second < 5; second++) { w.wait(1000); await w.tick(host, v) }
  assert.equal(await hostOf(v), host.key.id)
  assert.deepEqual([host.lobby.isHost, v.lobby.isHost, v.hosts.length], [true, false, 1])
  // It sleeps a second time: the host answered in between, so it is given the short wait again.
  w.wait(60_000)
  await v.lobby.tick()
  await w.settle()
  assert.deepEqual([v.lobby.isHost, v.hosts.length, host.hosts.length], [false, 1, 1], 'nor after a second sleep: an answer gives the short wait back')
  for (let second = 0; second < 5; second++) { w.wait(1000); await w.tick(host, v) }
  assert.deepEqual([host.lobby.isHost, v.lobby.isHost, v.hosts.length], [true, false, 1])
  // And a host that really is gone is still replaced after the wait, counted in seconds this member was awake for.
  await w.kill(host)
  let took = null
  for (let second = 1; second <= 14 && took == null; second++) { w.wait(1000); await w.tick(v); if (v.lobby.isHost) took = second }
  assert.ok(took >= 8 && took <= 12, `took over ${took} s after the host went`)
})

await ok('a member whose turns keep coming late still counts a gone host as gone: a pause buys one short wait, not one per pause', async () => {
  // v's app gets its turn only every six seconds (the audit's measurement: with the whole gap given back at every late
  // turn, v never followed the next host in 400 s).
  {
    const w = await world({ sleptMs: 5000 })
    const host = await w.join('host')
    const next = await w.join('next')
    const v = await w.join('v')
    await w.mesh(host, next, v)
    for (let second = 0; second < 4; second++) { w.wait(1000); await w.tick(host, next, v) }
    w.asleep.add(v)
    // With the host there, late turns change nothing: it answers the question each turn asks.
    for (let second = 1; second <= 36; second++) { w.wait(1000); await w.tick(...(second % 6 === 0 ? [host, next, v] : [host, next])) }
    assert.deepEqual([await hostOf(v) === host.key.id, v.hosts.length, host.hosts.length], [true, 1, 1], 'no host change while the host is there')
    await w.kill(host)
    let followed = null
    for (let second = 1; second <= 40 && followed == null; second++) {
      w.wait(1000)
      await w.tick(...(second % 6 === 0 ? [next, v] : [next]))
      if (await hostOf(v) === next.key.id) followed = second
    }
    assert.ok(followed != null && followed <= 24, `v followed the next host ${followed} s after the host went (its turns six seconds apart)`)
  }
  // The same member as the one next in line: it takes over itself.
  {
    const w = await world({ sleptMs: 5000 })
    const host = await w.join('host')
    const v = await w.join('v')
    await w.mesh(host, v)
    for (let second = 0; second < 4; second++) { w.wait(1000); await w.tick(host, v) }
    w.asleep.add(v)
    await w.silence(host, v)
    let took = null
    for (let turn = 1; turn <= 8 && took == null; turn++) { w.wait(6000); await w.tick(v); if (v.lobby.isHost) took = turn * 6 }
    assert.ok(took != null && took <= 24, `took over ${took} s after the host went silent on a held line`)
  }
})

await ok('a host that was already out of reach before a member\'s clock jumped gets no short wait from the jump', async () => {
  const w = await world({ sleptMs: 5000 })
  const host = await w.join('host')
  const next = await w.join('next')
  const v = await w.join('v')
  await w.mesh(host, next, v)
  for (let second = 0; second < 4; second++) { w.wait(1000); await w.tick(host, next, v) }
  // The host goes. The member next in line answers "are you there" and does nothing else for now (its app gets no turn),
  // so v, behind it in line, waits: fifteen seconds in which v itself runs as it should and counts the host out.
  await w.kill(host)
  w.asleep.add(next)
  for (let second = 0; second < 15; second++) { w.wait(1000); await w.tick(v) }
  assert.deepEqual([v.lobby.isHost, await hostOf(v) === host.key.id], [false, true], 'v is not next in line, and the one that is is in reach')
  // Then v's own clock jumps a minute. Meanwhile the next in line runs again and, after its own short wait, takes over.
  w.asleep.add(v)
  w.wait(53_000)
  await w.tick(next)
  w.wait(7000)
  await w.tick(next, v)
  assert.equal(next.lobby.isHost, true, 'the next in line took over')
  assert.equal(await hostOf(v), next.key.id, 'v follows at once: its jump bought the long-gone host nothing')
})

await ok('the role is handed only to a member that answers: one that is gone but still listed is not offered and not handed to', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  await w.mesh(host, b, c)
  for (let second = 0; second < 3; second++) { w.wait(1000); await w.tick(host, b, c) }
  assert.deepEqual([host.lobby.answering(b.key.id), host.lobby.answering(c.key.id), host.lobby.answering('0'.repeat(32)), host.lobby.answering(host.key.id)], [true, true, false, false], 'the members that answer, and nobody else')
  // b goes silent; whoever carries its line to the host holds it open, so the host's list still has it.
  await w.silence(b, host, c)
  for (let second = 0; second < 4; second++) { w.wait(1000); await w.tick(host, c) }
  assert.equal(host.lobby.answering(b.key.id), true, 'four seconds on it still counts as answering (one lost answer is not gone)')
  w.wait(2000)
  await w.tick(host, c)
  assert.equal(host.lobby.answering(b.key.id), false, 'six seconds on it does not')
  assert.deepEqual(host.lists.at(-1), [host.key.id, b.key.id, c.key.id], 'though it is still on the list')
  assert.equal(await host.lobby.handOver(b.key.id), false, 'and the role is not handed to it')
  assert.equal(host.lobby.isHost, true)
  assert.equal(host.lobby.answering(c.key.id), true)
  assert.equal(await host.lobby.handOver(c.key.id), true, 'a member that answers can be made the host, as before')
  await w.settle()
  assert.equal(c.lobby.isHost, true)
})

await ok('a member that only lost its connection and took over is on the list again once it follows the host again; one that was in reach all the time is not', async () => {
  const w = await world()
  const host = await w.join('host')
  const b = await w.join('b')
  const c = await w.join('c')
  const evil = await w.puppet('evil')
  await w.mesh(host, b, c)
  await w.connect(host, evil)
  const seconds = async (count, ...list) => { for (let second = 0; second < count; second++) { w.wait(1000); await w.tick(...list) } }
  await seconds(3, host, b, c)
  // b alone loses everybody, and takes over for itself.
  await w.disconnect(b, c)
  await w.disconnect(host, b)
  await seconds(12, host, b, c)
  assert.equal(b.lobby.isHost, true)
  // A take-over signed meanwhile by a member the host hears all the time.
  await evil.say(host, { kind: 'state', chain: await evil.takeOver(), list: null, pick: null })
  await evil.say(host, { kind: 'state', chain: evil.told().chain, list: null, pick: null })
  await seconds(1, host, b, c)
  assert.equal(host.lobby.canHandOver(evil.key.id), false)
  assert.equal(await host.lobby.handOver(evil.key.id), false, 'following the host again does not help it')
  // b is back, and its take-over is now of a term the host has left behind: it is followed by nobody, and b can be host as before.
  await w.connect(host, b)
  await w.connect(b, c)
  await seconds(2, host, b, c)
  for (const member of [host, b, c]) assert.equal(await hostOf(member), host.key.id, member.name)
  // The same once more, with nobody's answer before it: the host itself answers b's take-over.
  await w.disconnect(b, c)
  await w.disconnect(host, b)
  await seconds(12, host, b, c)
  assert.equal(b.lobby.isHost, true)
  await w.connect(host, b)
  await seconds(2, host, b, c)
  for (const member of [host, b, c]) assert.equal(await hostOf(member), host.key.id, member.name)
  assert.deepEqual([...host.lists.at(-1)].sort(), [host.key.id, b.key.id, c.key.id].sort())
  assert.equal(host.lobby.canHandOver(b.key.id), true)
  assert.equal(await host.lobby.handOver(b.key.id), true)
  await w.settle()
  assert.equal(b.lobby.isHost, true)
})

await ok('the same with two members: the one that lost its connection hosts when the host leaves', async () => {
  for (const isHostAsleep of [false, true]) {
    const w = await world({ sleptMs: 5000 })
    const host = await w.join('host')
    const b = await w.join('b')
    await w.connect(host, b)
    const seconds = async (count, ...list) => { for (let second = 0; second < count; second++) { w.wait(1000); await w.tick(...list) } }
    await seconds(3, host, b)
    if (isHostAsleep) { // its line stays open, and nothing is heard over it
      w.asleep.add(host)
      const answer = host.lobby.receive
      const unheard = []
      host.lobby.receive = (...told) => { unheard.push(told); return Promise.resolve() }
      await seconds(12, b)
      assert.equal(b.lobby.isHost, true)
      host.lobby.receive = answer
      w.asleep.delete(host)
      host.lobby.tick()
      for (const told of unheard) { host.lobby.receive(...told); await host.lobby.settled() }
      await w.settle()
    } else {
      await w.disconnect(host, b)
      await seconds(12, host, b)
      await w.connect(host, b)
    }
    await seconds(3, host, b)
    assert.deepEqual([host.lobby.isHost, b.lobby.isHost], [true, false])
    assert.equal(host.lobby.canHandOver(b.key.id), true, `asleep: ${isHostAsleep}`)
    await host.lobby.leaving()
    await w.settle()
    assert.equal(b.lobby.isHost, true)
  }
})

await ok('a lobby nobody can host is told from one whose members are only slow to answer', async () => {
  const w = await world()
  const late = await w.join('late')
  const friend = await w.join('friend')
  assert.equal(late.lobby.isHostless, true, 'nobody there, and its creator\'s key is gone')
  await w.connect(late, friend)
  for (let second = 0; second < 3; second++) { w.wait(1000); await w.tick(late, friend) }
  assert.deepEqual([late.lobby.isHostless, friend.lobby.isHostless], [true, true])
  const host = await w.join('host')
  // The host is reached, and has not said a word yet.
  const answer = host.lobby.receive
  const held = []
  host.lobby.receive = (...told) => { held.push(told); return Promise.resolve() }
  await w.connect(late, host)
  w.wait(60_000)
  await w.tick(late)
  assert.equal(late.lobby.isHostless, false, 'only slow')
  host.lobby.receive = answer
  for (const told of held) await host.lobby.receive(...told)
  await w.settle()
  w.wait(1000)
  await w.tick(late)
  assert.deepEqual([late.lobby.isHostless, late.lobby.isHostHere, await hostOf(late)], [false, true, host.key.id])
  // The host is gone: the next in line is about to take over, so this is no such lobby either.
  await w.kill(host)
  w.wait(HOST_GONE_MS + 1)
  assert.equal(late.lobby.isHostless, false)
  await w.tick(late)
  assert.equal(late.lobby.isHost, true)
  assert.equal(late.lobby.isHostless, false)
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
