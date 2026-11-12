// node --experimental-default-type=module common/modules/lobbyHostWords.selftest.mjs
// Watch Together's words about the host: the one question per host, and the line every member reads when the host changes.
import assert from 'node:assert/strict'
import { trustQuestion, hostChangeLine, playingLine, DOWNLOAD_CODE, TRUST_MEANS, HOST_MARK, MAKE_HOST, NOT_DOWNLOADED_LINE, NOT_DOWNLOADED_BUTTON, FINDING_HOST } from './lobbyHostWords.js'

// The question (coordinator's ruling 2026-11-12: "Do you trust {host}? Shiru will download what they choose." Yes / No).
assert.deepEqual(trustQuestion({ hostName: 'Alice' }), { title: 'Do you trust Alice?', yes: 'Yes', no: 'No' })
assert.equal(TRUST_MEANS, 'Shiru will download what they choose.')
// A host with no name here (not signed in): still one plain question.
for (const none of [null, undefined, '', '   ', 7]) assert.equal(trustQuestion({ hostName: none }).title, "Do you trust this lobby's host?")
assert.equal(trustQuestion().title, "Do you trust this lobby's host?")
// The host changed since the viewer was last asked: the question says so.
assert.equal(trustQuestion({ hostName: 'Bob', isNew: true }).title, 'Bob is the host now. Do you trust them?')
assert.equal(trustQuestion({ isNew: true }).title, 'This lobby has a new host. Do you trust them?')
assert.equal(trustQuestion({ hostName: '  Alice ' }).title, 'Do you trust Alice?', 'a name is trimmed')
// A host who did not create the lobby (coordinator's text 2026-11-12): the question says so, first host heard of or not.
assert.equal(trustQuestion({ hostName: 'Bob', notCreator: true }).title, "Bob is now this lobby's host. They did not create it. Do you trust them?")
assert.equal(trustQuestion({ hostName: 'Bob', notCreator: true, isNew: true }).title, "Bob is now this lobby's host. They did not create it. Do you trust them?")
assert.equal(trustQuestion({ notCreator: true }).title, 'This lobby has a new host. They did not create it. Do you trust them?')
assert.deepEqual([trustQuestion({ notCreator: true }).yes, trustQuestion({ notCreator: true }).no], ['Yes', 'No'])
// The creator, host again after handing the role on: the plain "is the host now".
assert.equal(trustQuestion({ hostName: 'Alice', isNew: true, notCreator: false }).title, 'Alice is the host now. Do you trust them?')

// What the question is about: who plays what (no code of the download: coordinator 2026-11-12).
assert.equal(playingLine({ hostName: 'Alice', name: '[Group] Show - 05.mkv' }), 'Alice is playing [Group] Show - 05.mkv.')
assert.equal(playingLine({ name: '[Group] Show - 05.mkv' }), 'The host is playing [Group] Show - 05.mkv.')
assert.equal(playingLine({ hostName: 'Alice' }), 'Alice is playing a download with no name.')
assert.equal(playingLine(), 'The host is playing a download with no name.')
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
for (const text of [TRUST_MEANS, NOT_DOWNLOADED_LINE, FINDING_HOST, trustQuestion({ hostName: 'A', isNew: true }).title, hostChangeLine({ why: 'takeover' })]) {
  assert.doesNotMatch(text, /\b(peer|key|fingerprint|signed|torrent|magnet|sync|term)\b/i, text)
}

console.log('lobbyHostWords selftest: ok')
