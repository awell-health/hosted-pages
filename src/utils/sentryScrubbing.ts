/**
 * Last line of defence against patient data reaching Sentry.
 *
 * Wired into `beforeSend` and `beforeSendLog` in both Sentry configs, so it
 * covers every error event and every log line — including the ones that call
 * `Sentry.logger` directly instead of going through `logger`.
 *
 * Call sites should still log identifiers only (see `activityLogContext.ts`).
 * This guards against the ones that attach whole domain objects: an activity's
 * `indirect_object` is the patient, and GraphQL variables carry form answers.
 */

export const FILTERED = '[Filtered]'

/**
 * Keys whose value is filtered wherever they appear, at any depth.
 *
 * - `indirect_object`: the patient an activity is about, including their name.
 * - `response` / `responses` / `answers`: form answers.
 * - `variables`: GraphQL variables, which carry form answers and data points.
 */
const SENSITIVE_KEYS = new Set([
  'indirect_object',
  'response',
  'responses',
  'answers',
  'variables',
])

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const scrub = (value: unknown, seen: WeakSet<object>): unknown => {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value
    seen.add(value)
    return value.map((item) => scrub(item, seen))
  }

  if (!isPlainObject(value)) return value
  if (seen.has(value)) return value
  seen.add(value)

  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [
      key,
      SENSITIVE_KEYS.has(key) ? FILTERED : scrub(nested, seen),
    ])
  )
}

/**
 * Returns a copy of `value` with every sensitive key filtered. Errors, dates
 * and other class instances are passed through untouched.
 */
export const scrubSensitive = <T>(value: T): T =>
  scrub(value, new WeakSet()) as T

/** For `beforeSend`: scrubs an error event's `contexts` and `extra`. */
export const scrubEvent = <T extends { contexts?: unknown; extra?: unknown }>(
  event: T
): T => ({
  ...event,
  ...(event.contexts !== undefined && {
    contexts: scrubSensitive(event.contexts),
  }),
  ...(event.extra !== undefined && { extra: scrubSensitive(event.extra) }),
})

/** For `beforeSendLog`: scrubs a log's attributes. */
export const scrubLog = <T extends { attributes?: Record<string, unknown> }>(
  log: T
): T =>
  log.attributes === undefined
    ? log
    : { ...log, attributes: scrubSensitive(log.attributes) }
