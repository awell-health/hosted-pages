import jwt from 'jsonwebtoken'
import { environment } from '../types'

type Field = { id: string; value?: string | null }
type Setting = { key: string; value?: string | null }

export type AuthorizeExtensionActivityResult =
  | {
      ok: true
      session: { id: string; pathway_id: string; tenant_id?: string }
      fields: Field[]
      settings: Setting[]
    }
  | { ok: false; status: 401 | 403 | 502; reason: string }

const QUERY = `
  query AuthorizeHostedExtensionActivity($id: String!) {
    hostedSession {
      session { id pathway_id status }
      metadata { tenant_id }
    }
    extensionActivityRecord(id: $id) {
      record {
        pathway_id
        plugin_key
        plugin_action_key
        fields { id value }
        settings { key value }
      }
    }
  }
`

/**
 * A server route acting for a hosted session must not trust the browser: a
 * session id alone proves nothing, because /api/session signs a token for any
 * id. This asks orchestration, with that session's own token, whether the
 * session is active and whether the activity is in its care flow and is the
 * expected action. Callers read customer-specific values from `fields` and
 * `settings`, never from the request.
 */
export async function authorizeHostedExtensionActivity({
  sessionId,
  activityId,
  pluginKey,
  pluginActionKey,
}: {
  sessionId: string
  activityId: string
  /** The extension, when its action key alone does not identify it. */
  pluginKey?: string
  pluginActionKey: string
}): Promise<AuthorizeExtensionActivityResult> {
  const token = jwt.sign(
    { session_id: sessionId, username: environment.apiGatewayConsumerName },
    environment.jwtAuthSecret,
    { issuer: environment.jwtAuthKey, subject: sessionId }
  )

  let body: any
  try {
    const response = await fetch(environment.orchestrationApiUrl, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables: { id: activityId } }),
    })
    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: 401, reason: 'session rejected' }
    }
    if (!response.ok) {
      // A token naming no session is refused while orchestration builds its
      // context, which Apollo answers as HTTP 500 with code UNAUTHORIZED.
      const failure = await response.json().catch(() => undefined)
      const unauthorized = failure?.errors?.some(
        (error: any) => error?.extensions?.code === 'UNAUTHORIZED'
      )
      if (unauthorized) {
        return { ok: false, status: 401, reason: 'session not found' }
      }
      return {
        ok: false,
        status: 502,
        reason: `orchestration ${response.status}`,
      }
    }
    body = await response.json()
  } catch {
    return { ok: false, status: 502, reason: 'orchestration unreachable' }
  }

  const session = body?.data?.hostedSession?.session
  if (session?.id !== sessionId) {
    return { ok: false, status: 401, reason: 'session not found' }
  }
  if (session.status !== 'ACTIVE') {
    return { ok: false, status: 401, reason: 'session not active' }
  }

  const record = body?.data?.extensionActivityRecord?.record
  if (
    !record ||
    record.pathway_id !== session.pathway_id ||
    (pluginKey !== undefined && record.plugin_key !== pluginKey) ||
    record.plugin_action_key !== pluginActionKey
  ) {
    return { ok: false, status: 403, reason: 'activity not in session' }
  }

  return {
    ok: true,
    session: {
      id: session.id,
      pathway_id: session.pathway_id,
      tenant_id: body.data.hostedSession.metadata?.tenant_id ?? undefined,
    },
    fields: Array.isArray(record.fields) ? record.fields : [],
    settings: Array.isArray(record.settings) ? record.settings : [],
  }
}
