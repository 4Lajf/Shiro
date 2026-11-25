/**
 * Live OpenAPI 3.1.0 loader and parser for the Anime Release Index API & RSS page.
 * Always fetches `{baseUrl}/openapi.json` directly from the release index server.
 */

/**
 * Fetch live `/openapi.json` from the release index server.
 * @param {string} baseUrl
 */
export async function loadOpenApiSpec (baseUrl) {
  const base = String(baseUrl || 'https://anime.anithing.moe').replace(/\/+$/, '')
  const res = await fetch(`${base}/openapi.json`, { headers: { accept: 'application/json' } })
  if (!res.ok) {
    throw new Error(`Could not load ${base}/openapi.json (HTTP ${res.status}).`)
  }
  const body = await res.json().catch(() => null)
  if (!body || typeof body !== 'object' || !body.paths || typeof body.paths !== 'object') {
    throw new Error(`Invalid OpenAPI specification returned by ${base}/openapi.json.`)
  }
  return { spec: body }
}

/** Resolve an internal JSON Pointer `$ref` (`#/components/schemas/...`) safely. */
export function resolveSchema (spec, schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 8) return schema || null
  if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/')) {
    const parts = schema.$ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
    let cur = spec
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in cur) cur = cur[p]
      else return schema
    }
    return resolveSchema(spec, cur, depth + 1)
  }
  return schema
}

/** Format a JSON Schema type cleanly (`integer`, `string | null`, `array<object>`, enum values). */
export function schemaTypeLabel (spec, rawSchema) {
  const s = resolveSchema(spec, rawSchema)
  if (!s) return 'any'
  if (Array.isArray(s.enum) && s.enum.length) return s.enum.map((v) => JSON.stringify(v)).join(' | ')
  const t = Array.isArray(s.type) ? s.type.join(' | ') : (s.type || 'object')
  if (t === 'array' && s.items) {
    const itemType = schemaTypeLabel(spec, s.items)
    return `array<${itemType}>`
  }
  return s.format ? `${t} (${s.format})` : t
}

/**
 * Render a JSON Schema object as a readable, indented TypeScript/JSON-like object schema block
 * (resolving all nested `$ref`s recursively).
 */
export function formatSchemaObject (spec, rawSchema, indent = 0, depth = 0) {
  const s = resolveSchema(spec, rawSchema)
  if (!s || typeof s !== 'object') return 'any'
  if (depth > 5) return schemaTypeLabel(spec, s)
  const pad = '  '.repeat(indent)
  const inner = '  '.repeat(indent + 1)

  if (s.type === 'array' && s.items) {
    const item = resolveSchema(spec, s.items)
    if (item?.properties) {
      return `[\n${inner}${formatSchemaObject(spec, item, indent + 1, depth + 1)}\n${pad}]`
    }
    return `${schemaTypeLabel(spec, item)}[]`
  }

  if (s.properties && typeof s.properties === 'object') {
    const req = new Set(Array.isArray(s.required) ? s.required : [])
    const entries = Object.entries(s.properties)
    if (!entries.length) return '{}'
    const lines = entries.map(([key, prop]) => {
      const resolved = resolveSchema(spec, prop)
      const opt = req.size && !req.has(key) ? '?' : ''
      const val = (resolved?.properties || (resolved?.type === 'array' && resolveSchema(spec, resolved.items)?.properties))
        ? formatSchemaObject(spec, resolved, indent + 1, depth + 1)
        : schemaTypeLabel(spec, resolved)
      const note = resolved?.description && !val.includes('\n') ? `  // ${resolved.description}` : ''
      return `${inner}${key}${opt}: ${val}${note}`
    })
    return `{\n${lines.join('\n')}\n${pad}}`
  }

  return schemaTypeLabel(spec, s)
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete']

/**
 * Parse an OpenAPI 3.x document into flat, UI-ready tags and endpoint descriptors.
 * @param {any} spec
 * @param {string} fallbackBase
 */
export function parseOpenApiSpec (spec, fallbackBase = 'https://anime.anithing.moe') {
  const baseUrl = String(spec?.servers?.[0]?.url || fallbackBase).replace(/\/+$/, '')
  const endpoints = []
  const tagOrder = new Map()
  const tags = Array.isArray(spec?.tags) ? spec.tags.map((t, i) => { tagOrder.set(t.name, i); return { name: t.name, description: t.description || '' } }) : []

  for (const [pathStr, pathItem] of Object.entries(spec?.paths || {})) {
    if (!pathItem || typeof pathItem !== 'object') continue
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : []
    for (const method of HTTP_METHODS) {
      const op = pathItem[method]
      if (!op || typeof op !== 'object') continue
      const params = [...sharedParams, ...(Array.isArray(op.parameters) ? op.parameters : [])].map((p) => {
        const resolved = resolveSchema(spec, p)
        const schema = resolveSchema(spec, resolved?.schema)
        const example = resolved?.example ?? schema?.example ?? schema?.default ?? (Array.isArray(schema?.enum) ? schema.enum[0] : undefined)
        return {
          name: String(resolved?.name || ''),
          in: String(resolved?.in || 'query'),
          required: !!resolved?.required,
          description: String(resolved?.description || ''),
          type: schemaTypeLabel(spec, schema),
          example: example != null ? String(example) : ''
        }
      })

      const responses = Object.entries(op.responses || {}).map(([code, r]) => {
        const contentEntries = Object.entries(r?.content || {})
        const primary = contentEntries[0] || null
        const contentType = primary ? primary[0] : ''
        const mediaObj = primary ? primary[1] : null
        const schemaText = mediaObj?.schema ? formatSchemaObject(spec, mediaObj.schema) : ''
        let exampleText = ''
        if (mediaObj?.example !== undefined) {
          exampleText = typeof mediaObj.example === 'string'
            ? mediaObj.example
            : JSON.stringify(mediaObj.example, null, 2)
        }
        const headers = Object.entries(r?.headers || {}).map(([hName, hVal]) => ({
          name: hName,
          description: String(hVal?.description || ''),
          type: schemaTypeLabel(spec, hVal?.schema)
        }))
        return {
          code,
          description: String(r?.description || ''),
          contentType,
          headers,
          schemaText,
          exampleText
        }
      })

      const opTags = Array.isArray(op.tags) && op.tags.length ? op.tags : ['General']
      for (const tn of opTags) {
        if (!tagOrder.has(tn)) {
          tagOrder.set(tn, tags.length)
          tags.push({ name: tn, description: '' })
        }
      }

      endpoints.push({
        id: `${method}:${pathStr}`,
        method: method.toUpperCase(),
        path: pathStr,
        operationId: op.operationId || `${method}_${pathStr}`,
        summary: String(op.summary || pathStr),
        description: String(op.description || ''),
        tags: opTags,
        parameters: params,
        responses
      })
    }
  }

  return {
    title: String(spec?.info?.title || 'Anime Release Index API'),
    version: String(spec?.info?.version || '1.0.0'),
    openapiVersion: String(spec?.openapi || '3.1.0'),
    summary: String(spec?.info?.summary || ''),
    description: String(spec?.info?.description || ''),
    baseUrl,
    tags,
    endpoints
  }
}

/** Materialize a concrete URL from an endpoint template + parameter values map. */
export function buildEndpointUrl (baseUrl, endpoint, values = {}) {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  let pathStr = endpoint.path
  const query = new URLSearchParams()
  for (const p of endpoint.parameters || []) {
    const raw = values[p.name] !== undefined ? String(values[p.name]).trim() : (p.required ? p.example : '')
    if (p.in === 'path') {
      pathStr = pathStr.replace(`{${p.name}}`, encodeURIComponent(raw || p.example || `{${p.name}}`))
    } else if (p.in === 'query' && raw) {
      query.set(p.name, raw)
    }
  }
  const qs = query.toString()
  return `${base}${pathStr}${qs ? `?${qs}` : ''}`
}

/** Generate clean `curl` and `fetch()` snippets for an endpoint. */
export function endpointSnippets (baseUrl, endpoint, values = {}) {
  const url = buildEndpointUrl(baseUrl, endpoint, values)
  const isXml = endpoint.path.endsWith('.xml') || endpoint.path.startsWith('/torznab')
  return {
    curl: `curl -s "${url}"`,
    js: `const res = await fetch(${JSON.stringify(url)})\nconst data = await res.${isXml ? 'text()' : 'json()'}`
  }
}
