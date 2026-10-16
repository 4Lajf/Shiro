import assert from 'node:assert/strict'
import {
  inferUnbracketedReleaseGroup,
  applyInferredReleaseGroup,
  isWeakReleaseGroup
} from './anitomyGroup.js'

/** @type {Array<[string, string | null]>} */
const cases = [
  ['Chainsmoker Cat S01E03 NF WEB-DL VARYG (Yani Neko)', 'VARYG'],
  ['Chainsmoker.Cat.S01E03.NF.WEB-DL.VARYG.(Yani.Neko)', 'VARYG'],
  ['Chainsmoker Cat S01E03 NF WEB-DL VARYG (Yani Neko) [B698E4ED]', 'VARYG'],
  // https://nyaa.si/view/2135252
  ['Skeleton Knight in Another World S02E03 1080p CR WEB-DL DUAL AAC2.0 H 264-VARYG (Gaikotsu Kishi-sama, Tadaima Isekai e Odekakechuu, Dual-Audio, Multi-Subs)', 'VARYG'],
  ['Show.S01E01.1080p.WEB-DL.x264-VARYG', 'VARYG'],
  ['Show 03 WEB-DL SubsPlease', null],
  ['[SubsPlease] Show - 03 (1080p)', null]
]

let failed = 0
for (const [title, expect] of cases) {
  const got = inferUnbracketedReleaseGroup(title)
  try {
    assert.equal(got, expect, title)
    console.log('ok', expect ?? 'null', '←', title)
  } catch (e) {
    failed++
    console.error('FAIL', e instanceof Error ? e.message : e, { got, expect })
  }
}

const firstTitle = cases[0][0]
const obj = { release_group: 'Yani Neko', file_name: firstTitle }
assert.equal(isWeakReleaseGroup(obj.release_group), true)
assert.equal(applyInferredReleaseGroup(obj, firstTitle), 'VARYG')
assert.equal(obj.release_group, 'VARYG')
console.log('ok overwrite weak alias group')

if (failed) process.exit(1)
console.log(`${cases.length + 1} assertions passed`)
