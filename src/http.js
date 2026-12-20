/**
 * Tiny HTTP plumbing for the plugin's JSON API.
 *
 * Node's `http` request/response objects only, no framework: the route is one
 * prefix on the Host's own webServer, and every answer is `application/json`.
 * Errors thrown while reading or parsing a body become a status code instead
 * of a 500, so a malformed request can never look like a broken Host.
 */

/** An error carrying the HTTP status the router should answer with. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

/**
 * Answer with one JSON document. Never throws: a client that vanished mid
 * request must not turn into an unhandled rejection.
 */
export function sendJson(res, status, value) {
  let body
  try {
    body = JSON.stringify(value)
  } catch {
    body = JSON.stringify({ ok: false, error: 'the response could not be serialized' })
    status = 500
  }
  try {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  } catch {
    /* socket already gone */
  }
}

/**
 * Read and parse a JSON request body.
 *
 * @param req — the incoming request.
 * @param maxBytes — hard cap; larger bodies are refused with 413.
 * @returns the parsed value (an empty body parses to `undefined`).
 * @throws {HttpError} 413 on an oversized body, 400 on an unparseable one.
 */
export async function readJsonBody(req, maxBytes = 128 * 1024) {
  const declared = Number(req.headers?.['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, `request body exceeds ${maxBytes} bytes`)
  }
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) throw new HttpError(413, `request body exceeds ${maxBytes} bytes`)
    chunks.push(chunk)
  }
  if (total === 0) return undefined
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim().length === 0) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpError(400, 'request body is not valid JSON')
  }
}

/**
 * Normalize the part of a request URL below one route prefix.
 * The webServer only hands over the raw `req.url`; the router receives
 * `/state` or `/assign` (with any query string removed).
 */
export function relativePath(url, prefix) {
  let pathname
  try {
    pathname = new URL(url ?? '/', 'http://workspace-mode.invalid').pathname
  } catch {
    pathname = '/'
  }
  if (pathname === prefix) return '/'
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length)
  return pathname
}
