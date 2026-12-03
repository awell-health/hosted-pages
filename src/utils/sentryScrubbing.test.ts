import { describe, expect, it } from 'vitest'
import {
  FILTERED,
  scrubEvent,
  scrubLog,
  scrubSensitive,
} from './sentryScrubbing'

describe('scrubSensitive', () => {
  it('filters the patient on an activity (indirect_object) and keeps the ids', () => {
    const activity = {
      id: 'act-1',
      object: { id: 'form-1', type: 'FORM', name: 'Pré opératoire (1/3)' },
      indirect_object: { id: 'pat-1', type: 'PATIENT', name: 'Jane Doe' },
    }

    expect(scrubSensitive({ activity })).toEqual({
      activity: {
        id: 'act-1',
        object: { id: 'form-1', type: 'FORM', name: 'Pré opératoire (1/3)' },
        indirect_object: FILTERED,
      },
    })
  })

  it.each(['response', 'responses', 'answers', 'variables'])(
    'filters %s wherever it is nested',
    (key) => {
      const scrubbed = scrubSensitive({
        form: { [key]: [{ question_id: 'q1', value: 'secret' }] },
        list: [{ [key]: 'secret' }],
      })

      expect(scrubbed).toEqual({
        form: { [key]: FILTERED },
        list: [{ [key]: FILTERED }],
      })
    }
  )

  it('filters a serialised payload stored under a sensitive key', () => {
    expect(
      scrubSensitive({ graphql: { variables: '{"input":{"response":[]}}' } })
    ).toEqual({ graphql: { variables: FILTERED } })
  })

  it('leaves primitives and non-sensitive structures untouched', () => {
    const value = { a: 1, b: 'x', c: [1, 2], d: null, e: undefined }
    expect(scrubSensitive(value)).toEqual(value)
    expect(scrubSensitive('plain')).toBe('plain')
  })

  it('does not mutate its input', () => {
    const input = { activity: { indirect_object: { name: 'Jane Doe' } } }
    scrubSensitive(input)
    expect(input.activity.indirect_object.name).toBe('Jane Doe')
  })

  it('filters an object every time it appears, not just the first', () => {
    const activity = {
      id: 'act-1',
      indirect_object: { id: 'pat-1', name: 'Jane Doe' },
    }

    const scrubbed = scrubSensitive({
      currentActivity: activity,
      activities: [activity],
    })

    expect(scrubbed.currentActivity.indirect_object).toBe(FILTERED)
    expect(scrubbed.activities[0].indirect_object).toBe(FILTERED)
    expect(JSON.stringify(scrubbed)).not.toContain('Jane Doe')
  })

  it('scrubs inside a circular reference and keeps the cycle', () => {
    const node: Record<string, unknown> = {
      id: 'n',
      indirect_object: { name: 'Jane Doe' },
    }
    node.self = node

    const scrubbed = scrubSensitive(node) as Record<string, any>

    expect(scrubbed.indirect_object).toBe(FILTERED)
    expect(scrubbed.self).toBe(scrubbed)
    expect(scrubbed.self.indirect_object).toBe(FILTERED)
  })

  it('keeps Error and Date instances as they are', () => {
    const error = new Error('boom')
    const date = new Date(0)
    const scrubbed = scrubSensitive({ error, date })
    expect(scrubbed.error).toBe(error)
    expect(scrubbed.date).toBe(date)
  })
})

describe('scrubEvent', () => {
  it('scrubs contexts and extra on an error event', () => {
    const event = {
      contexts: {
        activity: { id: 'act-1', indirect_object: { name: 'Jane Doe' } },
        form: { response: '[{"value":"secret"}]' },
      },
      extra: { answers: { q1: 'secret' } },
    }

    expect(scrubEvent(event)).toEqual({
      contexts: {
        activity: { id: 'act-1', indirect_object: FILTERED },
        form: { response: FILTERED },
      },
      extra: { answers: FILTERED },
    })
  })

  it('returns events without contexts or extra unchanged', () => {
    const event: { message: string; contexts?: unknown } = {
      message: 'hello',
    }
    expect(scrubEvent(event)).toEqual({ message: 'hello' })
  })
})

describe('scrubLog', () => {
  it('scrubs log attributes', () => {
    const log = {
      level: 'info' as const,
      message: 'Submitting form',
      attributes: {
        form_id: 'form-1',
        response: [{ question_id: 'q1', value: '****' }],
        currentActivity: { id: 'act-1', indirect_object: { name: 'Jane' } },
      },
    }

    expect(scrubLog(log).attributes).toEqual({
      form_id: 'form-1',
      response: FILTERED,
      currentActivity: { id: 'act-1', indirect_object: FILTERED },
    })
  })

  it('returns logs without attributes unchanged', () => {
    const log: {
      level: 'info'
      message: string
      attributes?: Record<string, unknown>
    } = { level: 'info', message: 'hi' }
    expect(scrubLog(log)).toEqual(log)
  })
})
