import assert from 'node:assert/strict'
import { usableIndexUrl } from '../common/modules/homeNames.js'
import {
  getExtensionSetupSpec,
  shouldPromptExtensionSetup,
  formatSpeedBallpark,
  isOwnLocalIndexUrl,
  isExplicitExternalIndexUrl,
  isAllowedExtensionIndexRequest,
  buildExtensionSetupSettings,
  normalizeLocalIndexPort
} from '../common/modules/extensions/extensionSetup.js'

const sampleExt = {
  id: 'release-index',
  name: 'Release Matcher',
  version: '1.1.0',
  settings: [
    { key: 'sourcesUrl', type: 'text', label: 'Sources list URL', default: 'https://example.test/sources.json' },
    { key: 'indexUrl', type: 'text', label: 'Custom server URL', default: '' },
    { key: 'enableUsenet', type: 'toggle', label: 'Include Usenet results', default: true },
    { key: 'useAnizip', type: 'toggle', label: 'Use episode ID mappings', default: true },
    { key: 'amenzbApiKey', type: 'text', secret: true, label: 'ameNZB API key', default: '' }
  ],
  setup: {
    title: 'Release Matcher setup',
    subtitle: 'Pick your defaults.',
    fields: ['enableUsenet', 'useAnizip', 'amenzbApiKey', 'nonExistentField'],
    localIndex: {
      sourcesSetting: 'sourcesUrl',
      indexSetting: 'indexUrl',
      defaultPort: 8787,
      sizeMb: 210,
      episodeCount: 63600,
      liveSeconds: 10,
      indexedSeconds: 0.5
    }
  }
}

for (const [typed, used] of [
  ['https://a.example/key/', 'https://a.example/key'], ['http://nas.local:8787', 'http://nas.local:8787'], ['http://pc.fritz.box:8787/x', 'http://pc.fritz.box:8787/x'], ['http://nas:8787', 'http://nas:8787'],
  ['http://pc.tail1.ts.net', 'http://pc.tail1.ts.net'], ['http://[fd00::1]:8787', 'http://[fd00::1]:8787'], ['http://192.168.1.5:8787', 'http://192.168.1.5:8787'], ['http://100.100.1.1', 'http://100.100.1.1'],
  ['http://a.example/key', ''], ['http://8.8.8.8', ''], ['http://nas.local.evil.example', ''], ['http://[2001:db8::1]', ''], ['http://100.10.1.1', ''], ['https://a.example/k?key=abc', ''], ['https://me:pw@a.example', ''], ['ftp://nas', ''], ['http://.ts.net', ''], ['nas:8787', ''], ['', ''], [null, '']
]) assert.equal(usableIndexUrl(typed), used, String(typed))

let passed = 0
function check (name, fn) {
  fn()
  passed++
  console.log(`  ok - ${name}`)
}

check('getExtensionSetupSpec returns null when extension has no setup block', () => {
  assert.equal(getExtensionSetupSpec({ id: 'plain', name: 'Plain', settings: [] }), null)
  assert.equal(getExtensionSetupSpec(null), null)
})

check('getExtensionSetupSpec resolves known fields and normalizes localIndex metadata', () => {
  const spec = getExtensionSetupSpec(sampleExt)
  assert.ok(spec)
  assert.equal(spec.title, 'Release Matcher setup')
  assert.deepEqual(spec.fields.map((f) => f.key), ['enableUsenet', 'useAnizip', 'amenzbApiKey'])
  assert.equal(spec.localIndex.defaultPort, 8787)
  assert.equal(spec.localIndex.sizeMb, 210)
  assert.equal(spec.localIndex.episodeCount, 63600)
  assert.equal(spec.localIndex.liveSeconds, 10)
  assert.equal(spec.localIndex.indexedSeconds, 0.5)
})

check('formatSpeedBallpark formats 10s -> 0.5s cleanly', () => {
  assert.equal(formatSpeedBallpark({ liveSeconds: 10, indexedSeconds: 0.5 }), '~10s → ~0.5s')
  assert.equal(formatSpeedBallpark({ liveSeconds: 12, indexedSeconds: 1 }), '~12s → ~1s')
  assert.equal(formatSpeedBallpark(null), '~10s → ~0.5s')
})

check('shouldPromptExtensionSetup skips automatic prompt for localIndex extensions (auto-downloaded) and gates non-index extensions on setupDone', () => {
  const nonIndexExt = {
    ...sampleExt,
    setup: {
      title: 'Other setup',
      fields: ['enableUsenet']
    }
  }
  assert.equal(shouldPromptExtensionSetup(nonIndexExt, { enabled: false }), false)
  assert.equal(shouldPromptExtensionSetup(nonIndexExt, { enabled: true }), true)
  assert.equal(shouldPromptExtensionSetup(nonIndexExt, { enabled: true, setupDone: true }), false)
  assert.equal(shouldPromptExtensionSetup({ id: 'plain', settings: [] }, { enabled: true }), false)

  // Extensions with a supported localIndex auto-download in the background without popping up a blocking setup modal.
  assert.equal(shouldPromptExtensionSetup(sampleExt, { enabled: true, setupDone: false }, {
    onEnable: true,
    localIndexSupported: true,
    seedReady: false,
    seedImporting: false
  }), false)
  assert.equal(shouldPromptExtensionSetup(sampleExt, { enabled: true, setupDone: true }, {
    onEnable: true,
    localIndexSupported: true,
    seedReady: false,
    seedImporting: false
  }), false)

  // Platforms without localIndex support fall back to setupDone for fields, and skip localIndex-only specs.
  assert.equal(shouldPromptExtensionSetup(sampleExt, { enabled: true, setupDone: true }, {
    onEnable: true,
    localIndexSupported: false,
    seedReady: false
  }), false)
  assert.equal(shouldPromptExtensionSetup(sampleExt, { enabled: true, setupDone: false }, {
    onEnable: true,
    localIndexSupported: false,
    seedReady: false
  }), true)
  const localIndexOnlyExt = { ...sampleExt, setup: { localIndex: sampleExt.setup.localIndex } }
  assert.equal(shouldPromptExtensionSetup(localIndexOnlyExt, { enabled: true, setupDone: false }, {
    onEnable: true,
    localIndexSupported: false,
    seedReady: false
  }), false)
})

check('isOwnLocalIndexUrl matches loopback only and respects optional port', () => {
  assert.equal(isOwnLocalIndexUrl('http://127.0.0.1:8787', 8787), true)
  assert.equal(isOwnLocalIndexUrl('http://localhost:8787', 8787), true)
  assert.equal(isOwnLocalIndexUrl('http://127.0.0.1:9999', 8787), false)
  assert.equal(isOwnLocalIndexUrl('http://100.117.224.46:8787'), false)
  assert.equal(isOwnLocalIndexUrl('https://my-server.example'), false)
})

check('buildExtensionSetupSettings wires localUrl when enabled and preserves custom remote URL when disabled', () => {
  const spec = getExtensionSetupSpec(sampleExt)
  const enabled = buildExtensionSetupSettings(
    { sourcesUrl: 'https://example.test/sources.json', indexUrl: '', enableUsenet: true },
    {
      action: 'save',
      fieldValues: { enableUsenet: false, amenzbApiKey: 'key123' },
      localIndexSpec: spec.localIndex,
      enableLocalIndex: true,
      localUrl: 'http://127.0.0.1:8787'
    }
  )
  assert.equal(enabled.indexUrl, 'http://127.0.0.1:8787')
  assert.equal(enabled.enableUsenet, false)
  assert.equal(enabled.amenzbApiKey, 'key123')

  const disabledOwn = buildExtensionSetupSettings(enabled, {
    action: 'save',
    fieldValues: {},
    localIndexSpec: spec.localIndex,
    enableLocalIndex: false,
    previousLocalPort: 8787
  })
  assert.equal(disabledOwn.indexUrl, '')

  const disabledCustom = buildExtensionSetupSettings(
    { indexUrl: 'https://remote.example:8787' },
    {
      action: 'save',
      fieldValues: {},
      localIndexSpec: spec.localIndex,
      enableLocalIndex: false,
      previousLocalPort: 8787
    }
  )
  const explicitExternalLoopback = buildExtensionSetupSettings(
    { indexUrl: '' },
    {
      action: 'save',
      fieldValues: { indexUrl: 'http://127.0.0.1:8787' },
      localIndexSpec: spec.localIndex,
      enableLocalIndex: false,
      previousLocalPort: 8787
    }
  )
  assert.equal(explicitExternalLoopback.indexUrl, 'http://127.0.0.1:8787')
  assert.equal(isExplicitExternalIndexUrl('http://127.0.0.1:8787/', 'http://127.0.0.1:8787'), true)
  assert.equal(isExplicitExternalIndexUrl('http://127.0.0.1:8787', ''), false)
})

check('normalizeLocalIndexPort clamps invalid ports to fallback', () => {
  assert.equal(normalizeLocalIndexPort(8787), 8787)
  assert.equal(normalizeLocalIndexPort('9001'), 9001)
  assert.equal(normalizeLocalIndexPort(80, 8787), 8787)
  assert.equal(normalizeLocalIndexPort('abc', 8787), 8787)
})

check('isAllowedExtensionIndexRequest allows read/rank index endpoints and blocks admin/other paths', () => {
  const base = 'http://192.168.1.15:8789/remote/v1/index/0123456789abcdef0123456789abcdef'
  assert.equal(isAllowedExtensionIndexRequest(`${base}/health.json`, [base], 'GET'), true)
  assert.equal(isAllowedExtensionIndexRequest(`${base}/site.json`, [base], 'GET'), true)
  assert.equal(isAllowedExtensionIndexRequest(`${base}/anime/anilist/154587/1.rank.json`, [base], 'GET'), true)
  assert.equal(isAllowedExtensionIndexRequest(`${base}/requests`, [base], 'POST'), true)
  assert.equal(isAllowedExtensionIndexRequest(`${base}/rank`, [base], 'POST'), true)
  assert.equal(isAllowedExtensionIndexRequest(`${base}/rank/stream`, [base], 'POST'), true)
  assert.equal(isAllowedExtensionIndexRequest('http://192.168.1.15:8789/remote/v1/status', [base], 'GET'), false)
  assert.equal(isAllowedExtensionIndexRequest(`${base}/../status`, [base], 'GET'), false)
})

console.log(`extension-setup-selftest: ${passed}/${passed} passed`)
