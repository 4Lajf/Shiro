import assert from 'node:assert/strict'
import { encodeMessage, parseBuffer, hashPassword } from './client.js'

assert.equal(hashPassword('test').length, 32)
assert.ok(encodeMessage({ Hello: { username: 'a' } }).endsWith('\r\n'))

const { messages, rest } = parseBuffer('{"Hello":{"username":"Bob"}}\r\n{"List":null}\r\npartial')
assert.equal(messages.length, 2)
assert.equal(messages[0].Hello.username, 'Bob')
assert.equal(rest, 'partial')

console.log('syncplay selftest ok')
