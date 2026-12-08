#!/usr/bin/env node
/**
 * Local CORS proxy so Expo web (localhost) can call the remote API.
 * Usage: node ./scripts/dev-api-cors-proxy.mjs
 * Then EXPO_PUBLIC_API_URL=http://127.0.0.1:8099
 */
import http from 'node:http'

const TARGET = (process.env.NEXA_PROXY_TARGET || 'https://api.loopcstrategies.com').replace(/\/$/, '')
const PORT = Number(process.env.NEXA_PROXY_PORT || 8099)

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || '*'
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  res.setHeader('Vary', 'Origin')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  try {
    const url = `${TARGET}${req.url || '/'}`
    const headers = { ...req.headers }
    delete headers.host
    delete headers.origin
    delete headers.referer
    delete headers['content-length']

    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined

    const upstream = await fetch(url, {
      method: req.method,
      headers,
      body: body && req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined,
    })

    res.writeHead(upstream.status, {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
    })
    const buf = Buffer.from(await upstream.arrayBuffer())
    res.end(buf)
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: false, message: String(err?.message || err) }))
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Nexa CORS proxy listening on http://127.0.0.1:${PORT} → ${TARGET}`)
})
