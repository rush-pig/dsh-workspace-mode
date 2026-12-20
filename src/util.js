/** True for a non-null, non-array object (a dictionary or record). */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Message of an unknown thrown value. */
export function describe(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read one config field, unwrapping a volatile reference when present.
 * Our schema is not volatile, but a harness or a future composition may hand
 * us a reference object; unwrapping keeps the read harmless either way.
 */
export function fieldOf(source, key) {
  if (source === null || source === undefined) return undefined
  let value
  try {
    value = source[key]
  } catch {
    return undefined
  }
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}
