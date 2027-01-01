/**
 * The viewer's own rows on Home between two devices: whatever order they sync in, no row of either is lost, one deleted stays deleted,
 * and a feed with a key in its address never leaves its device.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs common/modules/remoteServer/ownRows.selftest.mjs
 */
import assert from 'node:assert/strict'
import { joinOwnRows, namesAfterRename, ownRowsToSend } from './ownRows.js'
import { homeAfterRename } from '../homeOwnSections.js'

const app = (title) => [title, 'N/A', ['TV']]
const row = (title, genre = 'Action') => [title, [genre], [], [], []]
const line = (title) => [title, 'TRENDING_DESC', ['TV', 'MOVIE']]
const names = (list) => (list || []).map(([title]) => title)

/** A device: its settings, what it last synced, the lines put aside. `isOld`: a Shiro that syncs Home's order alone. */
const device = (settings, isOld = false) => ({ settings: { customSections: [], rssFeedsNew: [], ...settings }, base: {}, aside: [], names: [], isOld })
const sends = (d) => JSON.parse(JSON.stringify(d.isOld ? { homeSections: d.settings.homeSections } : ownRowsToSend(d.settings, d.aside, d.base, d.names)))
const takes = (d, incoming) => {
  if (d.isOld) { d.settings.homeSections = incoming.homeSections; return }
  const { patch, aside, names } = joinOwnRows(d.settings, incoming, d.base, d.names)
  Object.assign(d.settings, JSON.parse(JSON.stringify(patch)))
  if (aside) d.aside = aside
  d.names = names
  d.base = incoming
}
/** The phone takes what the PC has, sends its own, and the PC takes that. */
const sync = (pc, phone) => {
  takes(phone, sends(pc))
  const sent = sends(phone)
  phone.base = sent
  takes(pc, { ...(phone.isOld ? sends(pc) : {}), ...sent })
}

{
  const pc = device({ homeSections: [app('Continue Watching'), line('Comedy night'), app('Trending Now')], customSections: [row('Comedy night', 'Comedy')] })
  const phone = device({ homeSections: [app('Trending Now'), line('Isekai')], customSections: [row('Isekai', 'Fantasy')] })
  sync(pc, phone)
  for (const d of [pc, phone]) {
    assert.deepEqual(names(d.settings.customSections).sort(), ['Comedy night', 'Isekai'])
    assert.deepEqual(names(d.settings.homeSections).sort(), ['Comedy night', 'Continue Watching', 'Isekai', 'Trending Now'])
  }
  const before = JSON.stringify([pc.settings, phone.settings])
  sync(pc, phone)
  assert.equal(JSON.stringify([pc.settings, phone.settings]), before, 'nothing more to do')

  phone.settings.customSections = phone.settings.customSections.filter(([title]) => title !== 'Comedy night')
  sync(pc, phone)
  assert.deepEqual(names(pc.settings.customSections), ['Isekai'], 'deleted on one, deleted on both')
  assert.ok(!names(phone.settings.homeSections).includes('Comedy night'))

  pc.settings.homeSections = [...pc.settings.homeSections].reverse()
  const order = names(pc.settings.homeSections)
  phone.settings.customSections.push(row('New here'))
  phone.settings.homeSections.push(line('New here'))
  sync(pc, phone)
  assert.deepEqual(names(phone.settings.homeSections).filter((title) => title !== 'New here'), order, 'the order of the PC')
  assert.ok(names(pc.settings.homeSections).includes('New here'), 'and the new row')
  console.log('  ok rows of both devices stay, a deleted one goes, the order follows')
}

{
  const pc = device({ homeSections: [line('Mine')], customSections: [row('Mine', 'Comedy')] })
  const phone = device({ homeSections: [line('Mine')], customSections: [row('Mine', 'Horror')] })
  sync(pc, phone)
  assert.deepEqual(pc.settings.customSections.map(([title, genres]) => [title, genres[0]]), [['Mine', 'Comedy'], ['Mine 2', 'Horror']])
  assert.deepEqual(names(phone.settings.homeSections).sort(), ['Mine', 'Mine 2'])
  console.log('  ok two different rows with one name are both kept')
}

{
  const secret = ['Tracker', 'https://t.example/rss?passkey=0123456789abcdef0123']
  const atHome = ['NAS', 'http://192.168.1.5/rss']
  const open = ['Open', 'https://feeds.example.org/rss?q=a']
  const pc = device({ homeSections: [line('Tracker'), app('Trending Now'), line('NAS'), line('Open')], rssFeedsNew: [secret, atHome, open, ['Unfinished', null]] })
  const phone = device({ homeSections: [app('Trending Now')] })
  assert.ok(!/passkey|192\.168|Tracker|NAS/.test(JSON.stringify(sends(pc))))
  sync(pc, phone)
  assert.deepEqual(phone.settings.rssFeedsNew, [open])
  assert.deepEqual(names(phone.settings.homeSections), ['Trending Now', 'Open'])
  phone.settings.homeSections = [line('Open'), app('Trending Now')]
  sync(pc, phone)
  assert.deepEqual(pc.settings.rssFeedsNew, [secret, atHome, open, ['Unfinished', null]])
  assert.deepEqual(names(pc.settings.homeSections), ['Tracker', 'Open', 'NAS', 'Trending Now'])
  console.log('  ok a feed with a key or at home stays, with its line')
}

{
  // A feed both have gets a key, or an address at home, on one of them: the other keeps its own.
  const open = ['Nyaa', 'https://feeds.example.org/rss?q=a']
  for (const address of ['https://t.example/rss?passkey=0123456789abcdef0123', 'http://192.168.1.5/rss', null]) {
    for (const isOnPc of [true, false]) {
      const pc = device({ homeSections: [line('Nyaa'), app('Trending Now')], rssFeedsNew: [open] })
      const phone = device({ homeSections: [app('Trending Now')] })
      sync(pc, phone)
      const [changed, other] = isOnPc ? [pc, phone] : [phone, pc]
      changed.settings.rssFeedsNew = [['Nyaa', address]]
      for (let i = 0; i < 3; i++) sync(pc, phone)
      assert.deepEqual([changed.settings.rssFeedsNew, other.settings.rssFeedsNew], [[['Nyaa', address]], [open]])
      assert.ok(names(other.settings.homeSections).includes('Nyaa'))
      assert.ok(!/passkey|192\.168/.test(JSON.stringify([sends(changed), other.settings])))
      if (!address) continue
      assert.deepEqual(names(changed.settings.homeSections), names(other.settings.homeSections))
      // Taken off Home on one, it is off on both, and the feeds stay.
      other.settings.homeSections = [app('Trending Now')]
      for (let i = 0; i < 2; i++) sync(pc, phone)
      assert.deepEqual([names(pc.settings.homeSections), names(phone.settings.homeSections)], [['Trending Now'], ['Trending Now']])
      assert.deepEqual([changed.settings.rssFeedsNew.length, other.settings.rssFeedsNew.length], [1, 1])
      // Deleted there on purpose: gone there, and the one with the key stays. Deleted where the key is: gone on both.
      const [forKey, forOther] = [structuredClone([pc, phone]), [pc, phone]]
      forOther[isOnPc ? 1 : 0].settings.rssFeedsNew = []
      for (let i = 0; i < 2; i++) sync(...forOther)
      assert.deepEqual([changed.settings.rssFeedsNew, other.settings.rssFeedsNew], [[['Nyaa', address]], []])
      forKey[isOnPc ? 0 : 1].settings.rssFeedsNew = []
      for (let i = 0; i < 2; i++) sync(...forKey)
      assert.deepEqual(forKey.map((d) => d.settings.rssFeedsNew), [[], []])
    }
  }
  console.log('  ok a shared feed that gets a key stays on the other device, and one deleted on purpose goes')
}

/** As the settings page does it: once for every letter typed. */
const rename = (d, index, ...typed) => {
  for (const name of typed) {
    d.names = namesAfterRename(d.settings, index, name, d.base, d.names)
    const homeSections = homeAfterRename(d.settings, 'rssFeedsNew', index, name)
    d.settings = { ...d.settings, homeSections, rssFeedsNew: d.settings.rssFeedsNew.map((feed, i) => i === index ? [name, ...feed.slice(1)] : feed) }
  }
}

{
  // A shared feed gets a key and another name on one device: the other keeps it as it was, under its old name.
  const open = ['Nyaa', 'https://feeds.example.org/rss?q=a']
  const other = ['Other', 'https://feeds.example.org/rss?q=b']
  const secret = 'https://t.example/rss?passkey=0123456789abcdef0123'
  for (const isOnPc of [true, false]) {
    for (const order of ['address, sync, name', 'address, name', 'name, address']) {
      const pc = device({ homeSections: [line('Nyaa'), app('Trending Now'), line('Other')], rssFeedsNew: [open, other] })
      const phone = device({ homeSections: [app('Trending Now')] })
      sync(pc, phone)
      const pair = [pc, phone]
      const [changed, same] = isOnPc ? pair : [phone, pc]
      const at = changed.settings.rssFeedsNew.findIndex(([title]) => title === 'Nyaa')
      const setAddress = () => { changed.settings.rssFeedsNew = changed.settings.rssFeedsNew.map((feed, i) => i === at ? [feed[0], secret] : feed) }
      if (order !== 'name, address') setAddress()
      if (order === 'address, sync, name') sync(pc, phone)
      rename(changed, at, 'Nya', '', 'Other', 'Mine') // on the way it has the name of another one
      if (order === 'name, address') setAddress()
      for (let i = 0; i < 3; i++) sync(pc, phone)
      const feedsOf = (d) => Object.fromEntries(d.settings.rssFeedsNew)
      assert.deepEqual(feedsOf(same), Object.fromEntries([open, other]), order)
      assert.deepEqual(feedsOf(changed), { Mine: secret, Other: other[1] }, order)
      assert.deepEqual(names(same.settings.homeSections).sort(), ['Nyaa', 'Other', 'Trending Now'])
      assert.deepEqual(names(changed.settings.homeSections), names(same.settings.homeSections).map((title) => title === 'Nyaa' ? 'Mine' : title))
      assert.ok(!/passkey|Mine/.test(JSON.stringify([sends(changed), same.settings])))

      const copy = () => { const both = structuredClone(pair); return { both, changed: both[isOnPc ? 0 : 1], same: both[isOnPc ? 1 : 0] } }
      const settle = ({ both }) => { for (let i = 0; i < 3; i++) sync(...both) }
      const without = (d, title) => { d.settings.rssFeedsNew = d.settings.rssFeedsNew.filter((feed) => feed[0] !== title) }

      const deleted = copy() // where the key is: gone on both
      without(deleted.changed, 'Mine')
      settle(deleted)
      assert.deepEqual(deleted.both.map(feedsOf), [{ Other: other[1] }, { Other: other[1] }])

      const deletedThere = copy() // the one with the key stays
      without(deletedThere.same, 'Nyaa')
      settle(deletedThere)
      assert.deepEqual([feedsOf(deletedThere.same), feedsOf(deletedThere.changed)], [{ Other: other[1] }, { Mine: secret, Other: other[1] }])
      assert.deepEqual(deletedThere.changed.names, [])

      const offHome = copy()
      offHome.same.settings.homeSections = [line('Other'), app('Trending Now')]
      settle(offHome)
      assert.deepEqual(offHome.both.map((d) => names(d.settings.homeSections)), [['Other', 'Trending Now'], ['Other', 'Trending Now']])

      const sameName = copy() // a new feed there has the very name this one has here
      sameName.same.settings.rssFeedsNew.push(['Mine', 'https://feeds.example.org/rss?q=c'])
      sameName.same.settings.homeSections.push(line('Mine'))
      settle(sameName)
      assert.deepEqual(feedsOf(sameName.changed), { 'Mine 2': secret, Other: other[1], Mine: 'https://feeds.example.org/rss?q=c' })
      assert.deepEqual(names(sameName.changed.settings.homeSections).sort(), ['Mine', 'Mine 2', 'Other', 'Trending Now'])
      assert.deepEqual(Object.keys(feedsOf(sameName.same)).sort(), ['Mine', 'Nyaa', 'Other'])

      const openAgain = copy() // shared again: it goes over as it is here
      openAgain.changed.settings.rssFeedsNew.find(([title]) => title === 'Mine')[1] = open[1]
      settle(openAgain)
      assert.deepEqual(openAgain.both.map(feedsOf), [{ Mine: open[1], Other: other[1] }, { Mine: open[1], Other: other[1] }])
    }
  }
  console.log('  ok a shared feed that gets a key and another name stays on the other device under its old one')
}

{
  // An older PC sends the names of its rows without the rows.
  const pc = device({ homeSections: [line('Comedy night'), app('Trending Now')], customSections: [row('Comedy night')] }, true)
  const phone = device({ homeSections: [app('Trending Now'), line('Isekai')], customSections: [row('Isekai')] })
  sync(pc, phone)
  assert.deepEqual(names(phone.settings.homeSections).sort(), ['Isekai', 'Trending Now'], 'no name without a row')
  assert.ok(names(pc.settings.homeSections).includes('Comedy night'), 'its own row stays on its Home')
  // And an older phone, which took the PC's order.
  const old = device({ homeSections: [] }, true)
  const newPc = device({ homeSections: [line('Comedy night'), app('Trending Now')], customSections: [row('Comedy night')] })
  sync(newPc, old)
  old.settings.homeSections = [...old.settings.homeSections].reverse()
  takes(newPc, { ...sends(newPc), ...sends(old) })
  assert.deepEqual([names(newPc.settings.customSections), names(newPc.settings.homeSections)], [['Comedy night'], ['Trending Now', 'Comedy night']])
  // A feed with a key and another name here: the older one goes on with the name it knows, and its order is followed here.
  const oldPhone = device({ homeSections: [] }, true)
  const withFeed = device({ homeSections: [line('Nyaa'), app('Trending Now')], rssFeedsNew: [['Nyaa', 'https://feeds.example.org/rss?q=a']] })
  sync(withFeed, oldPhone)
  withFeed.settings.rssFeedsNew = [['Nyaa', 'http://192.168.1.5/rss']]
  rename(withFeed, 0, 'Mine')
  sync(withFeed, oldPhone)
  assert.deepEqual(names(oldPhone.settings.homeSections), ['Nyaa', 'Trending Now'])
  oldPhone.settings.homeSections = [...oldPhone.settings.homeSections].reverse()
  takes(withFeed, { ...sends(withFeed), ...sends(oldPhone) })
  assert.deepEqual([withFeed.settings.rssFeedsNew, names(withFeed.settings.homeSections)], [[['Mine', 'http://192.168.1.5/rss']], ['Trending Now', 'Mine']])
  console.log('  ok with an older Shiro on either side')
}

console.log('own-rows selftest: ok')
