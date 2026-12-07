import type { NextApiRequest, NextApiResponse } from 'next'
import { getAccessToken } from '../auth'
import { isEmpty } from 'lodash'
import { getWpEnvSettings, API_METHODS, API_ROUTES } from '../../settings'
import { ProvidersResponse } from '../../../../../src/components/Extension/PrivateExtensions/WP/RequestingProviderLookUp/types'
import { AnonymousActionKeys } from '../../../../../src/components/Extension/types'
import { logger, LogEvent } from '../../../../../src/utils/logging'
import { authorizeHostedExtensionActivity } from '../../../../../lib/authorizeHostedExtensionActivity'

/**
 * The site id is read from the activity's `patient` field, never from the
 * request. Digits only: it goes into the P360 path.
 */
export const siteIdOf = (
  fields: Array<{ id: string; value?: string | null }>
) => {
  try {
    const patient = fields.find((field) => field.id === 'patient')?.value
    const siteId = String(JSON.parse(patient ?? 'null')?.site?.Id ?? '')
    return /^\d+$/.test(siteId) ? siteId : undefined
  } catch {
    return undefined
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end('Method Not Allowed')
  }

  const logMessage = 'WP: Get requesting providers'
  const { sessionId, activityId } = req.body ?? {}
  if (typeof sessionId !== 'string' || typeof activityId !== 'string') {
    return res.status(401).json({ error: 'Unauthorized', errorCode: '401' })
  }

  const authorization = await authorizeHostedExtensionActivity({
    sessionId,
    activityId,
    pluginActionKey: AnonymousActionKeys.WP_REQUESTING_PROVIDER_LOOKUP,
  })
  if (!authorization.ok) {
    logger.warn(
      `${logMessage}: refused - ${authorization.reason}`,
      LogEvent.WP_API_REQUEST,
      {
        errorCode: authorization.status,
        context: { session: { id: sessionId } },
      }
    )
    return res.status(authorization.status).json({
      error: authorization.status === 502 ? 'Bad Gateway' : 'Unauthorized',
      errorCode: String(authorization.status),
    })
  }

  const session = authorization.session.id
  const pathway = authorization.session.pathway_id
  const tenant = authorization.session.tenant_id

  const siteId = siteIdOf(authorization.fields)
  if (siteId === undefined) {
    logger.warn(
      `${logMessage}: failed - activity has no valid site id`,
      LogEvent.WP_API_REQUEST,
      { context: { session: { id: session, pathway_id: pathway }, tenant } }
    )
    return res.status(404).json({ data: [] })
  }

  const settings = getWpEnvSettings()
  const url = `${settings.WP_P360_BASE_URL}${
    API_ROUTES[API_METHODS.GET_REQUESTING_PROVIDERS]
  }/${encodeURIComponent(siteId)}`

  try {
    const accessToken = await getAccessToken({ settings })

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'wp-partner-key': settings.WP_P360_PARTNER_KEY,
      },
    })

    if (!response.ok) {
      const responseBody = await response.json()
      logger.error(`${logMessage}: failed`, LogEvent.WP_API_REQUEST, {
        requestUrl: url,
        responseBody,
        errorCode: response.status,
        responseText: response.statusText,
        context: {
          session: {
            id: session,
            pathway_id: pathway,
          },
          tenant,
        },
      })
      return res.status(response.status).json({
        error: `Request failed with status ${response.status}`,
        errorCode: String(response.status),
      })
    }

    const jsonRes: ProvidersResponse = await response.json()

    if (isEmpty(jsonRes.data)) {
      logger.warn(
        `${logMessage}: failed - no data returned`,
        LogEvent.WP_API_REQUEST,
        {
          requestUrl: url,
          responseBody: jsonRes,
          responseText: response.statusText,
          errorCode: response.status,
          context: {
            session: {
              id: session,
              pathway_id: pathway,
            },
            tenant,
          },
        }
      )
      return res.status(404).json({ data: [] })
    }
    logger.info(`${logMessage}: success`, LogEvent.WP_API_REQUEST, {
      requestUrl: url,
      responseBody: jsonRes,
      context: {
        session: {
          id: session,
          pathway_id: pathway,
        },
        tenant,
      },
    })
    return res.status(200).json(jsonRes)
  } catch (error) {
    const errMessage = 'Internal Server Error'
    logger.error(
      `${logMessage}: failed - ${errMessage}`,
      LogEvent.WP_API_REQUEST,
      {
        requestUrl: url,
        error,
        context: {
          session: {
            id: session,
            pathway_id: pathway,
          },
          tenant,
        },
      }
    )
    return res.status(500).json({
      error: errMessage,
      errorCode: '500',
    })
  }
}
