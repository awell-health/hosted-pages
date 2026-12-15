import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextApiRequest, NextApiResponse } from 'next'

const stripe = vi.hoisted(() => {
  Object.assign(process.env, {
    HOSTED_PAGES_AUTH_SECRET: 'test-secret',
    HOSTED_PAGES_AUTH_KEY: 'test-key',
    HOSTED_PAGES_CONSUMER_NAME: 'hosted-pages',
    NEXT_PUBLIC_URL_ORCHESTRATION_API: 'https://orchestration.test/graphql',
    TENANT_STRIPE_TEST_MODE: 'sk_test_tenant',
    OTHER_STRIPE_TEST_MODE: 'sk_test_other',
  })
  return { secrets: [] as string[], prices: [] as string[] }
})

vi.mock('stripe', () => ({
  default: class {
    constructor(secret: string) {
      stripe.secrets.push(secret)
    }
    checkout = {
      sessions: {
        create: async (params: any) => {
          stripe.prices.push(params.line_items[0].price)
          return { client_secret: 'cs_secret' }
        },
        retrieve: async () => ({ status: 'complete' }),
      },
    }
  },
}))

import handler from '../../pages/api/stripe/session'

const IDS = { sessionId: 'session-1', activityId: 'record-1' }
const RECORD = {
  pathway_id: 'pathway-1',
  plugin_key: 'stripe',
  plugin_action_key: 'embeddedCheckout',
  fields: [
    { id: 'item', value: 'price_configured' },
    { id: 'mode', value: 'payment' },
  ],
  settings: [
    { key: 'mode', value: 'Test' },
    { key: 'hostedPagesEnvironmentVariable', value: 'TENANT_STRIPE' },
  ],
}

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status })

// Orchestration's answer: the session and record, or an unknown-session error.
const stubOrchestration = (record: object | null = RECORD, known = true) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      known
        ? json({
            data: {
              hostedSession: {
                session: {
                  id: 'session-1',
                  pathway_id: 'pathway-1',
                  status: 'ACTIVE',
                },
              },
              extensionActivityRecord: record && { record },
            },
          })
        : json({ errors: [{ extensions: { code: 'UNAUTHORIZED' } }] }, 500)
    )
  )

const call = async (method: string, body?: object, query: object = {}) => {
  const res: any = {
    setHeader: () => res,
    status: (code: number) => ((res.statusCode = code), res),
    json: (payload: unknown) => ((res.body = payload), res),
    send: (payload: unknown) => (
      (res.statusCode ??= 200), (res.body = payload), res
    ),
    end: () => res,
  }
  const req = { method, body, query, headers: { origin: 'https://pages.test' } }
  await handler(req as unknown as NextApiRequest, res as NextApiResponse)
  return res
}

beforeEach(() => {
  stripe.secrets.length = 0
  stripe.prices.length = 0
})
afterEach(() => vi.unstubAllGlobals())

describe('POST /api/stripe/session', () => {
  it.each<[string, object, () => void, number]>([
    [
      'the old call shape, naming a secret and a price',
      {
        hostedPagesEnvironmentVariable: 'TENANT_STRIPE',
        stripeMode: 'Test',
        item: 'price_x',
        mode: 'payment',
      },
      () => stubOrchestration(),
      401,
    ],
    ['an unknown session', IDS, () => stubOrchestration(RECORD, false), 401],
    [
      "another care flow's activity",
      IDS,
      () => stubOrchestration({ ...RECORD, pathway_id: 'other' }),
      403,
    ],
    [
      'embeddedCheckout of another extension',
      IDS,
      () => stubOrchestration({ ...RECORD, plugin_key: 'experimental' }),
      403,
    ],
  ])('refuses %s without touching Stripe', async (_, body, stub, status) => {
    stub()
    const res = await call('POST', body)
    expect(res.statusCode).toBe(status)
    expect(stripe.secrets).toEqual([])
  })

  it("uses the activity's own secret and price, not the caller's", async () => {
    stubOrchestration()
    const res = await call('POST', {
      ...IDS,
      hostedPagesEnvironmentVariable: 'OTHER_STRIPE',
      item: 'price_cheaper',
    })
    expect(res.body).toEqual({ clientSecret: 'cs_secret' })
    expect(stripe.secrets).toEqual(['sk_test_tenant'])
    expect(stripe.prices).toEqual(['price_configured'])
  })
})

describe('GET /api/stripe/session', () => {
  it('refuses a status check without a session', async () => {
    stubOrchestration()
    const res = await call('GET', undefined, {
      stripeSessionId: 'cs_1',
      hostedPagesEnvironmentVariable: 'TENANT_STRIPE',
      stripeMode: 'Test',
    })
    expect(res.statusCode).toBe(401)
    expect(stripe.secrets).toEqual([])
  })

  it("reads the status with the activity's own secret", async () => {
    stubOrchestration()
    const res = await call('GET', undefined, {
      stripeSessionId: 'cs_1',
      ...IDS,
    })
    expect(res.body).toEqual({ status: 'complete' })
    expect(stripe.secrets).toEqual(['sk_test_tenant'])
  })
})
