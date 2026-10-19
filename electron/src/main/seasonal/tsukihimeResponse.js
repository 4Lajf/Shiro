import { tsukihimeRoute, tsukihimeSemantic404 } from './providerHealth.js'
import { tsukihimeLookupId, tsukihimeTorrentRows } from './tsukihimeParse.js'

const CONTROL = { anilist: 'https://api.tsukihime.org/v1/animes/anilist/1', anidb: 'https://api.tsukihime.org/v1/animes/anidb/1', episode: 'https://api.tsukihime.org/v1/animes/2020/episodes/1' }
export function validTsukihimeRouteProof (proof, now = Date.now()) {
  if (!proof || proof.status !== 200 || !Number.isFinite(proof.at) || now < proof.at || now - proof.at > 300_000 ||
      tsukihimeRoute(proof.url) !== proof.route || typeof proof.body !== 'string' || proof.body.length > 2 * 1024 * 1024) return false
  try {
    const body = JSON.parse(proof.body)
    if (proof.route !== 'episode') return !!tsukihimeLookupId(body)
    tsukihimeTorrentRows(body)
    return true
  } catch { return false }
}

/** Keep the HTTP404 observation intact. Only a typed same-route control allows an explicit
 * absent-index result; a route typo, HTML404, malformed response or failed control throws.
 * `proofPerAnswer: true` (the strict benchmark's answer-driven transport only) keeps no proof
 * and no failed-control cooldown: every semantic 404 asks its own control, so whether a control
 * is sent never depends on when an earlier answer arrived. */
export function createTsukihimeTextRequester ({ request, now = Date.now, onSemantic404 = () => {}, proofPerAnswer = false }) {
  const proofs = new Map()
  const failedControls = new Map()
  return async function fetchText (url, context = {}) {
    const response = await request(url, context)
    const route = tsukihimeRoute(url)
    if (response.status >= 200 && response.status < 300) {
      const proof = { route, url, status: response.status, body: response.body, at: now() }
      if (!proofPerAnswer && validTsukihimeRouteProof(proof, now())) proofs.set(route, proof)
      return response.body
    }
    if (tsukihimeSemantic404(url, response.status, response.body, { route, valid: true })) {
      let proof = proofPerAnswer ? undefined : proofs.get(route)
      if (!validTsukihimeRouteProof(proof, now()) && (proofPerAnswer || now() >= (failedControls.get(route) || 0))) {
        failedControls.set(route, now() + 60_000)
        try {
          const control = await request(CONTROL[route], { ...context, routeProofControl: true })
          proof = { route, url: CONTROL[route], status: control.status, body: control.body, at: now() }
          if (validTsukihimeRouteProof(proof, now())) { proofs.set(route, proof); failedControls.delete(route) }
        } catch {}
      }
      if (validTsukihimeRouteProof(proof, now())) {
        await onSemantic404(response, { version: 'tsukihime-semantic-not-found-v1', url, status: 404, body: response.body, observedAt: now(), control: proof })
        return '{"data":null}'
      }
    }
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
  }
}
