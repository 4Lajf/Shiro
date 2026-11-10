import assert from 'node:assert/strict'
import { makePortGate } from './portGate.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

// The preload's own use of the gate, as in preload.js: send() waits for the gate, then posts to the port attached at that time.
function bridge () {
  const gate = makePortGate()
  let port = null
  return {
    send: (message) => { gate.ready.then(() => { if (port) port.push(message) }) },
    attach: (next) => { port = next; gate.open() },
    detach: () => { port = null; gate.close() }
  }
}

// 1. A message sent before the first port goes out when the port is attached.
{
  const b = bridge()
  const port = []
  b.send('first')
  await tick()
  assert.deepEqual(port, [])
  b.attach(port)
  await tick()
  assert.deepEqual(port, ['first'])
}

// 2. The engine crashed: the port is detached, then every reconnect try detaches again before it asks for a port. A download asked
// for between the tries must still reach the new engine. (Failed before the gate: each detach replaced the promise the message
// waited on.)
{
  const b = bridge()
  const old = []
  b.attach(old)
  await tick()
  b.detach() // the crash
  b.send('queued in the gap')
  b.detach() // reconnect try 1 (fails)
  b.send('queued later in the gap')
  b.detach() // reconnect try 2
  await tick()
  const fresh = []
  b.attach(fresh)
  await tick()
  assert.deepEqual(fresh, ['queued in the gap', 'queued later in the gap'])
  assert.deepEqual(old, [], 'nothing goes to the dead port')
}

// 3. After a reconnect a new message goes to the new port at once, and a later crash makes messages wait again.
{
  const b = bridge()
  const one = []
  b.attach(one)
  b.send('a')
  await tick()
  assert.deepEqual(one, ['a'])
  b.detach()
  b.send('b')
  await tick()
  assert.deepEqual(one, ['a'])
  const two = []
  b.attach(two)
  await tick()
  assert.deepEqual(two, ['b'])
}

console.log('portGate selftest passed')
