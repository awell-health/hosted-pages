import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextApiRequest, NextApiResponse } from 'next'

vi.hoisted(() => {
  Object.assign(process.env, {
    HOSTED_PAGES_CONSUMER_NAME: 'hosted-pages',
    HOSTED_PAGES_AUTH_SECRET: 'test-secret',
    HOSTED_PAGES_AUTH_KEY: 'test-key',
    NEXT_PUBLIC_URL_ORCHESTRATION_API: 'https://orchestration.test/graphql',
    WP_P360_BASE_URL: 'https://p360.test',
    WP_P360_AUTH_URL: 'https://p360-auth.test/token',
    WP_P360_CLIENT_ID: 'client',
    WP_P360_CLIENT_SECRET: 'secret',
    WP_P360_PARTNER_KEY: 'partner',
  })
})

vi.mock('../../pages/api/wp/lookup/auth', () => ({
  getAccessToken: vi.fn(async () => 'p360-token'),
}))

import handler from '../../pages/api/wp/lookup/providers'

const BODY = { sessionId: 'session-1', activityId: 'record-1' }
const PROVIDERS = {
  data: [{ siteName: 'Site', provider: 'Doe, Jane', reference: 'user/1' }],
}
const SESSION = { id: 'session-1', pathway_id: 'pathway-1', status: 'ACTIVE' }
const recordFor = (siteId: unknown = 3) => ({
  pathway_id: 'pathway-1',
  plugin_action_key: 'wpRequestingProviderSelect',
  fields: [{ id: 'patient', value: JSON.stringify({ site: { Id: siteId } }) }],
})

type Orchestration = {
  status?: number
  session?: object | null
  record?: object | null
  errors?: object[]
}

// What orchestration answers when the token names no session: Apollo turns
// the AuthorizationError thrown while building the context into an HTTP 500.
const UNKNOWN_SESSION = {
  status: 500,
  errors: [
    {
      message:
        'Context creation failed: The hosted session the token names does not exist',
      extensions: { code: 'UNAUTHORIZED' },
    },
  ],
}

let p360Urls: string[] = []

const stubFetch = ({
  status = 200,
  session = SESSION,
  record = recordFor(),
  errors,
}: Orchestration = {}) => {
  p360Urls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = String(input)
      if (url.startsWith('https://p360.test')) {
        p360Urls.push(url)
        return new Response(JSON.stringify(PROVIDERS), { status: 200 })
      }
      const data = {
        hostedSession: session && {
          session,
          metadata: { tenant_id: 'tenant-1' },
        },
        extensionActivityRecord: record && { record },
      }
      const body = errors ? { errors } : { data }
      return new Response(JSON.stringify(body), { status })
    })
  )
}

const call = async (method: string, body?: unknown) => {
  const res: any = {
    setHeader: () => res,
    status: (code: number) => ((res.statusCode = code), res),
    json: (payload: unknown) => ((res.body = payload), res),
    end: () => res,
  }
  await handler({ method, body } as NextApiRequest, res as NextApiResponse)
  return res
}

afterEach(() => vi.unstubAllGlobals())

describe('POST /api/wp/lookup/providers', () => {
  it.each<[string, string, unknown, Orchestration, number]>([
    ['a GET, the old call shape', 'GET', undefined, {}, 405],
    ['a call without a session and activity', 'POST', {}, {}, 401],
    [
      'a session orchestration does not know',
      'POST',
      BODY,
      { session: null },
      401,
    ],
    [
      'a session the token names that does not exist (HTTP 500, UNAUTHORIZED)',
      'POST',
      BODY,
      UNKNOWN_SESSION,
      401,
    ],
    [
      'a session token orchestration rejects',
      'POST',
      BODY,
      { status: 401 },
      401,
    ],
    [
      'an answer for a different session',
      'POST',
      BODY,
      { session: { ...SESSION, id: 'other' } },
      401,
    ],
    [
      'a session that is no longer active',
      'POST',
      BODY,
      { session: { ...SESSION, status: 'COMPLETED' } },
      401,
    ],
    ['a missing activity', 'POST', BODY, { record: null }, 403],
    [
      "another care flow's activity",
      'POST',
      BODY,
      { record: { ...recordFor(), pathway_id: 'other' } },
      403,
    ],
    [
      'an activity that is not the WP lookup',
      'POST',
      BODY,
      { record: { ...recordFor(), plugin_action_key: 'redirect' } },
      403,
    ],
    [
      'a site id that is not digits',
      'POST',
      BODY,
      { record: recordFor('../x') },
      404,
    ],
    ['orchestration being down', 'POST', BODY, { status: 500 }, 502],
  ])(
    'refuses %s without calling P360',
    async (_, method, body, orchestration, status) => {
      stubFetch(orchestration)
      const res = await call(method, body)
      expect(res.statusCode).toBe(status)
      expect(p360Urls).toEqual([])
    }
  )

  it("lists the providers of the activity's own site", async () => {
    stubFetch()
    const res = await call('POST', BODY)
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual(PROVIDERS)
    expect(p360Urls).toEqual(['https://p360.test/requesting-providers/3'])
  })

  it('asks orchestration with a token for the session it names', async () => {
    stubFetch()
    await call('POST', BODY)
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    const token = (init.headers as Record<string, string>).authorization.split(
      ' '
    )[1]
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString()
    )
    expect(claims).toMatchObject({ sub: 'session-1', iss: 'test-key' })
    expect(JSON.parse(String(init.body)).variables).toEqual({ id: 'record-1' })
  })
})
