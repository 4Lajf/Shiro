// node --experimental-default-type=module common/modules/lobbyHostWords.selftest.mjs
// Watch Together's words about the host: member list labels and the line every member reads when the host changes.
import assert from 'node:assert/strict'
import { hostChangeLine, DOWNLOAD_CODE, HOST_MARK, MAKE_HOST, NOT_DOWNLOADED_LINE, NOT_DOWNLOADED_BUTTON, FINDING_HOST, LOBBY_OVER, HOST_IS_BACK, hostNotChangedLine } from './lobbyHostWords.js'

assert.equal(DOWNLOAD_CODE, 'Download code')

// The line when the host changes. The lobby's first host is no change.
assert.equal(hostChangeLine({ why: 'start', mine: true }), '')
assert.equal(hostChangeLine({ why: 'start', newName: 'Alice' }), '')
assert.equal(hostChangeLine(), '')
// Handed over by the host.
assert.equal(hostChangeLine({ why: 'handover', newName: 'Bob', oldName: 'Alice' }), 'Bob is now the host.')
assert.equal(hostChangeLine({ why: 'handover', mine: true, oldName: 'Alice' }), 'You are now the host.')
assert.equal(hostChangeLine({ why: 'handover' }), 'Another member is now the host.')
// The host left: the next person in line has the role.
// "left" only when the host's own signed leave reached this member; a host that could not be reached is said so.
assert.equal(hostChangeLine({ why: 'left', newName: 'Bob', oldName: 'Alice' }), 'Alice left. Bob is now the host.')
assert.equal(hostChangeLine({ why: 'left', mine: true, oldName: 'Alice' }), 'Alice left. You are now the host.')
assert.equal(hostChangeLine({ why: 'left', mine: true }), 'The host left. You are now the host.')
assert.equal(hostChangeLine({ why: 'left' }), 'The host left. Another member is now the host.')
assert.equal(hostChangeLine({ why: 'takeover', newName: 'Bob', oldName: 'Alice' }), 'Alice could not be reached. Bob is now the host.')
assert.equal(hostChangeLine({ why: 'takeover', mine: true, oldName: 'Alice' }), 'Alice could not be reached. You are now the host.')
assert.equal(hostChangeLine({ why: 'takeover', mine: true }), 'The host could not be reached. You are now the host.')
assert.equal(hostChangeLine({ why: 'takeover' }), 'The host could not be reached. Another member is now the host.')

// The member list and the "No" case.
assert.deepEqual([HOST_MARK, MAKE_HOST], ['Host', 'Make host'])
assert.equal(NOT_DOWNLOADED_LINE, 'The host is playing something you have not downloaded.')
assert.equal(NOT_DOWNLOADED_BUTTON, 'Download')
// While no host is known (coordinator's text 2026-11-12).
assert.equal(FINDING_HOST, 'Finding out who hosts this lobby…')
// No word a viewer would not use.
assert.match(hostNotChangedLine('Bob'), /^Bob /)
assert.match(hostNotChangedLine(null), /^That member /)
for (const text of [NOT_DOWNLOADED_LINE, FINDING_HOST, LOBBY_OVER, HOST_IS_BACK, hostNotChangedLine('Bob'), hostChangeLine({ why: 'takeover' })]) {
  assert.doesNotMatch(text, /\b(peer|key|fingerprint|signed|torrent|magnet|sync|term)\b/i, text)
}

console.log('lobbyHostWords selftest: ok')
