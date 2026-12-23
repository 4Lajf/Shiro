/**
 * Webpack post-processing plugin (webOS-only) that transforms emitted `.css` assets for
 * LG webOS TV Chromium engines (webOS 6.0 Chrome 79 through webOS 26 Chrome 132):
 * 1. Unwraps `:where(...)` / `:is(...)` selectors (fixes `svelte-sonner` toasts on Chrome 79 & 87).
 * 2. Expands `inset:` shorthand -> `top`/`right`/`bottom`/`left` (Chrome 79).
 * 3. Wraps unguarded `color-mix(...)` declarations in `@supports (color: color-mix(in srgb, red, blue))`
 *    so `var()` fallbacks stay valid on Chrome 79-108 (webOS 6.0-24).
 * 4. Emits `:root.webos-no-flex-gap` margin fallbacks for every non-grid `gap` / `row-gap` / `column-gap`
 *    rule (fixes all ~500+ flex gaps on webOS 6.0 / Chrome 79 automatically).
 * 5. Emits `@supports not (container-type: inline-size)` fallbacks for widescreen `@container (min-width <= 960px)`
 *    rules (fixes Settings cards & mode banners on webOS 6.0-23 / Chrome < 105).
 * 6. Rewrites `format('woff2-variations')` -> `format('woff2')` in `@font-face` (fixes Nunito Variable loading
 *    on older webOS Chromium without duplicating base64 font data).
 * 7. Fixes root-relative `/icon_filled.png` -> `./icon_filled.png` in `index.html` for `file://`.
 */
const postcss = require('postcss')

function splitTopLevelCommas (str) {
  const parts = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (quote) {
      if (ch === quote && str[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(' || ch === '[') { depth++; continue }
    if (ch === ')' || ch === ']') { depth = Math.max(0, depth - 1); continue }
    if (ch === ',' && depth === 0) {
      parts.push(str.slice(start, i).trim())
      start = i + 1
    }
  }
  const tail = str.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function findMatchingParen (str, openIdx) {
  let depth = 0
  let quote = ''
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i]
    if (quote) {
      if (ch === quote && str[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * Expand `:where(...)` and `:is(...)` inside a single selector string into standard selectors.
 */
function expandWhereIsSingle (sel) {
  const m = /:(where|is)\(/i.exec(sel)
  if (!m) return [sel]
  const openIdx = m.index + m[0].length - 1
  const closeIdx = findMatchingParen(sel, openIdx)
  if (closeIdx < 0) return [sel]
  const prefix = sel.slice(0, m.index)
  const inner = sel.slice(openIdx + 1, closeIdx)
  const suffix = sel.slice(closeIdx + 1)
  const branches = splitTopLevelCommas(inner)
  const out = []
  for (const branch of branches) {
    if (!branch) continue
    const combined = `${prefix}${branch}${suffix}`
    out.push(...expandWhereIsSingle(combined))
  }
  return out.length ? out : [sel]
}

function unwrapWhereIsSelector (selectorStr) {
  if (!/:(where|is)\(/i.test(selectorStr)) return selectorStr
  const list = splitTopLevelCommas(selectorStr)
  const expanded = []
  for (const item of list) {
    expanded.push(...expandWhereIsSingle(item))
  }
  return expanded.join(', ')
}

function splitTopLevelSpaces (str) {
  const parts = []
  let depth = 0
  let quote = ''
  let start = -1
  const s = String(str || '').trim()
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      if (ch === quote && s[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      if (start < 0) start = i
      quote = ch
      continue
    }
    if (ch === '(' || ch === '[') {
      if (start < 0) start = i
      depth++
      continue
    }
    if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (/\s/.test(ch) && depth === 0) {
      if (start >= 0) {
        parts.push(s.slice(start, i))
        start = -1
      }
    } else if (start < 0) {
      start = i
    }
  }
  if (start >= 0) parts.push(s.slice(start))
  return parts
}

function expandInsetValue (val) {
  const parts = splitTopLevelSpaces(val)
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]]
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]]
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]]
  if (parts.length >= 4) return [parts[0], parts[1], parts[2], parts[3]]
  return null
}

function isInsideSupportsColorMix (node) {
  let p = node.parent
  while (p) {
    if (p.type === 'atrule' && p.name.toLowerCase() === 'supports' && /color-mix/i.test(p.params)) {
      return true
    }
    p = p.parent
  }
  return false
}

function isInsideKeyframes (node) {
  let p = node.parent
  while (p) {
    if (p.type === 'atrule' && /keyframes$/i.test(p.name)) return true
    p = p.parent
  }
  return false
}

function isZeroLength (val) {
  return !val || /^0(?:px|rem|em|%|vw|vh)?$/i.test(String(val).trim())
}

function scopeSelectorForNoFlexGap (selectorStr, suffix) {
  const list = splitTopLevelCommas(selectorStr)
  const out = []
  for (const raw of list) {
    const s = raw.trim()
    if (!s || /::(?:before|after|placeholder|backdrop|webkit-scrollbar)/i.test(s)) continue
    if (s.includes('.webos-no-flex-gap')) continue
    const tail = suffix ? ` ${suffix}` : ''
    if (/^:root\b/.test(s)) {
      out.push(`${s.replace(/^:root\b/, ':root.webos-no-flex-gap')}${tail}`)
    } else if (/^html\b/i.test(s)) {
      out.push(`${s.replace(/^html\b/i, 'html.webos-no-flex-gap')}${tail}`)
    } else {
      out.push(`:root.webos-no-flex-gap ${s}${tail}`)
    }
  }
  return out.join(', ')
}

function isInsideConditionalAtRule (node) {
  let p = node.parent
  while (p) {
    if (p.type === 'atrule') {
      const n = p.name.toLowerCase()
      if (n === 'media' || n === 'container') return true
    }
    p = p.parent
  }
  return false
}

function isPhoneScopedSelector (selectorStr) {
  return splitTopLevelCommas(selectorStr).every((part) => {
    const s = part.trim()
    return /:root\.phone\b|^\.phone\b|\s\.phone\b/.test(s) && !/:not\(\.phone\)/.test(s)
  })
}

function extractTargetSubjects (selectorStr) {
  const subjects = []
  for (const raw of splitTopLevelCommas(selectorStr)) {
    const cleaned = raw.trim()
    if (!cleaned) continue
    // Split combinators (` `, `>`, `+`, `~`) outside parentheses to get the rightmost compound selector
    let depth = 0
    let lastBreak = -1
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i]
      if (ch === '(' || ch === '[') depth++
      else if ((ch === ')' || ch === ']') && depth > 0) depth--
      else if (depth === 0 && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) {
        lastBreak = i
      }
    }
    const compound = cleaned.slice(lastBreak + 1).trim()
    // Strip pseudo-classes/elements and collapse repeated Svelte hashes (`.svelte-x.svelte-x` -> `.svelte-x`)
    const normalized = compound
      .replace(/:{1,2}[a-zA-Z0-9_-]+(?:\([^)]*\))?/g, '')
      .replace(/(\.svelte-[a-z0-9]+)\1+/gi, '$1')
      .trim()
    if (normalized) subjects.push(normalized)
  }
  return subjects
}

function transformWebOsCss (rawCss) {
  const root = postcss.parse(rawCss)

  // 1. Rewrite @font-face `format('woff2-variations')` -> `format('woff2')`
  root.walkAtRules('font-face', (atRule) => {
    atRule.walkDecls('src', (decl) => {
      if (/woff2-variations/i.test(decl.value)) {
        decl.value = decl.value.replace(/format\((['"]?)woff2-variations\1\)/gi, "format('woff2')")
      }
    })
  })

  // 2. Unwrap :where(...) and :is(...) + collect base layout traits (grid / column / wrap) across all rules
  const rulesToProcess = []
  root.walkRules((rule) => {
    if (!isInsideKeyframes(rule)) rulesToProcess.push(rule)
  })

  const gridTargets = new Set()
  const columnTargets = new Set()
  const wrapTargets = new Set()
  const autoMarginTargets = new Set()
  const marginSideRules = []

  for (const rule of rulesToProcess) {
    if (/:(where|is)\(/i.test(rule.selector)) {
      rule.selector = unwrapWhereIsSelector(rule.selector)
    }
    let dVal = ''
    let dirVal = ''
    let wVal = ''
    const sides = []
    rule.each((node) => {
      if (node.type !== 'decl') return
      const p = node.prop.toLowerCase()
      const v = node.value.trim()
      const vl = v.toLowerCase()
      if (p === 'display') dVal = vl
      else if (p === 'flex-direction') dirVal = vl
      else if (p === 'flex-wrap') wVal = vl
      else if (p === 'margin-left' || p === 'margin-right' || p === 'margin-top' || p === 'margin-bottom') {
        sides.push({ prop: p, value: v, isAuto: vl === 'auto' })
      }
      // LG webOS WebAppManager injects `* { font-family: "LG Display-Regular"; font-weight: 400 !important; }`.
      // Promoting author `font-weight` rules to `!important` beats `*` while preserving normal selector specificity & cascade.
      if (p === 'font-weight') {
        node.important = true
      }
    })
    const subjects = extractTargetSubjects(rule.selector)
    if (sides.length) {
      marginSideRules.push({ rule, sides, subjects })
      for (const s of sides) {
        if (s.isAuto) {
          for (const subj of subjects) autoMarginTargets.add(`${subj}|${s.prop}`)
        }
      }
    }
    // Only record base layout traits from unconditional, non-phone rules so phone/narrow `@media` `flex-wrap: wrap` never pollutes TV/desktop rows.
    if (!isInsideConditionalAtRule(rule) && !isPhoneScopedSelector(rule.selector)) {
      if (dVal === 'grid' || dVal === 'inline-grid') {
        for (const s of subjects) gridTargets.add(s)
      }
      if (dirVal.startsWith('column')) {
        for (const s of subjects) columnTargets.add(s)
      }
      if (wVal === 'wrap' || wVal === 'wrap-reverse') {
        for (const s of subjects) wrapTargets.add(s)
      }
    }
  }

  for (const rule of rulesToProcess) {
    // 2b. Expand `inset:` shorthand into top/right/bottom/left
    const insetDecls = []
    rule.each((node) => {
      if (node.type === 'decl' && node.prop.toLowerCase() === 'inset') insetDecls.push(node)
    })
    for (const decl of insetDecls) {
      const box = expandInsetValue(decl.value)
      if (!box) continue
      const props = ['top', 'right', 'bottom', 'left']
      for (let i = 0; i < 4; i++) {
        decl.cloneBefore({ prop: props[i], value: box[i], important: decl.important })
      }
      decl.remove()
    }

    // 2c. Move unguarded `color-mix(...)` declarations into `@supports (color: color-mix(in srgb, red, blue))`
    if (!isInsideSupportsColorMix(rule)) {
      const mixDecls = []
      rule.each((node) => {
        if (node.type === 'decl' && /color-mix\(/i.test(node.value)) mixDecls.push(node)
      })
      if (mixDecls.length) {
        const supportsAt = postcss.atRule({ name: 'supports', params: '(color: color-mix(in srgb, red, blue))' })
        const clonedRule = postcss.rule({ selector: rule.selector })
        for (const d of mixDecls) {
          clonedRule.append(d.clone())
          d.remove()
        }
        supportsAt.append(clonedRule)
        rule.after(supportsAt)
      }
    }

    // 2d. Emit `:root.webos-no-flex-gap` margin fallbacks for non-grid flex `gap` rules
    let displayVal = ''
    let directionVal = ''
    let wrapVal = ''
    let rowGap = ''
    let colGap = ''
    rule.each((node) => {
      if (node.type !== 'decl') return
      const p = node.prop.toLowerCase()
      const v = node.value.trim()
      if (p === 'display') displayVal = v.toLowerCase()
      else if (p === 'flex-direction') directionVal = v.toLowerCase()
      else if (p === 'flex-wrap') wrapVal = v.toLowerCase()
      else if (p === 'gap') {
        const parts = splitTopLevelSpaces(v)
        rowGap = parts[0] || ''
        colGap = parts[1] || parts[0] || ''
      } else if (p === 'row-gap') rowGap = v
      else if (p === 'column-gap') colGap = v
    })

    const subjects = extractTargetSubjects(rule.selector)
    const isExplicitFlex = displayVal === 'flex' || displayVal === 'inline-flex'
    const isGrid = displayVal === 'grid' || displayVal === 'inline-grid' || (!isExplicitFlex && subjects.some((s) => gridTargets.has(s)))
    if (!isGrid && (!isZeroLength(rowGap) || !isZeroLength(colGap))) {
      // Skip explicit grid-only utility selectors that lack display:grid in the same rule
      const looksGridOnly = /\b(?:grid|cards-grid|week-grid|cal-grid|calendar-grid)\b/i.test(rule.selector) && !displayVal.includes('flex')
      if (!looksGridOnly) {
        const isExplicitRow = directionVal === 'row' || directionVal === 'row-reverse'
        const isColumn = directionVal.startsWith('column') || /\.flex-column\b/.test(rule.selector) || (!isExplicitRow && subjects.some((s) => columnTargets.has(s)))
        const isReverse = directionVal.endsWith('-reverse')
        const isExplicitNoWrap = wrapVal === 'nowrap'
        const isWrap = wrapVal === 'wrap' || wrapVal === 'wrap-reverse' || /\.flex-wrap\b/.test(rule.selector) || (!isExplicitNoWrap && !directionVal && subjects.some((s) => wrapTargets.has(s)))
        if (isWrap) {
          const scoped = scopeSelectorForNoFlexGap(rule.selector, '> *')
          if (scoped) {
            const fb = postcss.rule({ selector: scoped })
            if (!isZeroLength(colGap)) fb.append({ prop: 'margin-right', value: colGap })
            if (!isZeroLength(rowGap)) fb.append({ prop: 'margin-bottom', value: rowGap })
            if (fb.nodes.length) rule.after(fb)
          }
        } else if (isColumn && !isZeroLength(rowGap)) {
          const scoped = scopeSelectorForNoFlexGap(rule.selector, '> * + *')
          if (scoped) {
            const fb = postcss.rule({ selector: scoped })
            fb.append({ prop: isReverse ? 'margin-bottom' : 'margin-top', value: rowGap, important: true })
            rule.after(fb)
          }
        } else if (!isColumn && !isZeroLength(colGap)) {
          const scoped = scopeSelectorForNoFlexGap(rule.selector, '> * + *:not(.ml-auto)')
          if (scoped) {
            const fb = postcss.rule({ selector: scoped })
            fb.append({ prop: isReverse ? 'margin-right' : 'margin-left', value: colGap, important: true })
            rule.after(fb)
          }
        }
      }
    }
  }

  // 2e. Re-assert `margin-{left,right,top,bottom}: auto` (and any later reset on the same target/side) under `:root:root.webos-no-flex-gap`
  // so single-axis `!important` flex-gap fallbacks never clobber auto margins (e.g. `.signin-dismiss`) or their responsive resets.
  for (const { rule, sides, subjects } of marginSideRules) {
    const matchedSides = sides.filter((s) => s.isAuto || subjects.some((subj) => autoMarginTargets.has(`${subj}|${s.prop}`)))
    if (!matchedSides.length) continue
    const scoped = scopeSelectorForNoFlexGap(rule.selector, '').trim().replace(/:root\.webos-no-flex-gap/g, ':root:root.webos-no-flex-gap')
    if (!scoped) continue
    const restore = postcss.rule({ selector: scoped })
    for (const s of matchedSides) {
      restore.append({ prop: s.prop, value: s.value, important: true })
    }
    rule.after(restore)
  }

  // 3. Emit `@supports not (container-type: inline-size)` fallbacks for widescreen `@container (min-width <= 960px / 96rem)`
  const containerRules = []
  root.walkAtRules('container', (atRule) => {
    const m = /min-width\s*:\s*(\d+(?:\.\d+)?)(px|rem)/i.exec(atRule.params)
    const px = m ? (m[2].toLowerCase() === 'rem' ? Number(m[1]) * 10 : Number(m[1])) : Infinity
    if (m && px <= 960 && !/max-width/i.test(atRule.params)) {
      containerRules.push(atRule)
    }
  })
  for (const atRule of containerRules) {
    const fallbackAt = postcss.atRule({ name: 'supports', params: 'not (container-type: inline-size)' })
    atRule.each((child) => fallbackAt.append(child.clone()))
    atRule.after(fallbackAt)
  }

  const out = root.toString()
  // Hard compile-time invariant: transformed CSS must always parse cleanly with zero syntax errors.
  postcss.parse(out)
  return out
}

class WebOsCssCompatPlugin {
  apply (compiler) {
    const { Compilation, sources } = compiler.webpack
    compiler.hooks.thisCompilation.tap('WebOsCssCompatPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: 'WebOsCssCompatPlugin',
          stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE
        },
        (assets) => {
          for (const filename of Object.keys(assets)) {
            if (filename.endsWith('.css')) {
              const raw = assets[filename].source().toString()
              const next = transformWebOsCss(raw)
              compilation.updateAsset(filename, new sources.RawSource(next))
            } else if (filename === 'index.html') {
              const raw = assets[filename].source().toString()
              const next = raw.replace(/href=['"]\/icon_filled\.png['"]/g, "href='./icon_filled.png'")
              if (next !== raw) {
                compilation.updateAsset(filename, new sources.RawSource(next))
              }
            }
          }
        }
      )
    })
  }
}

module.exports = { WebOsCssCompatPlugin, transformWebOsCss }
