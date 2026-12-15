import { toUpper } from 'lodash'
import type { NextApiRequest, NextApiResponse } from 'next'
import Stripe from 'stripe'
import { authorizeHostedExtensionActivity } from '../../../lib/authorizeHostedExtensionActivity'

/**
 * Reads the Stripe inputs from the activity the hosted session owns: the
 * secret variable and mode from the extension's settings, the price and
 * checkout mode from the action's fields. Answers the refusal itself and
 * returns undefined when the session or activity does not check out.
 */
async function checkoutOf(
  { sessionId, activityId }: { sessionId?: unknown; activityId?: unknown },
  res: NextApiResponse
) {
  if (typeof sessionId !== 'string' || typeof activityId !== 'string') {
    res.status(401).json('Unauthorized')
    return undefined
  }
  const authorization = await authorizeHostedExtensionActivity({
    sessionId,
    activityId,
    pluginKey: 'stripe',
    pluginActionKey: 'embeddedCheckout',
  })
  if (!authorization.ok) {
    res.status(authorization.status).json('Unauthorized')
    return undefined
  }
  const setting = (key: string) =>
    authorization.settings.find((entry) => entry.key === key)?.value ??
    undefined
  const field = (id: string) =>
    authorization.fields.find((entry) => entry.id === id)?.value ?? undefined
  return {
    hostedPagesSessionId: authorization.session.id,
    hostedPagesEnvironmentVariable: setting('hostedPagesEnvironmentVariable'),
    stripeMode: setting('mode'),
    mode: field('mode') as Stripe.Checkout.SessionCreateParams.Mode,
    item: field('item'),
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  switch (req.method) {
    case 'POST':
      try {
        const checkout = await checkoutOf(req.body ?? {}, res)
        if (!checkout) return
        const {
          hostedPagesSessionId,
          stripeMode,
          mode,
          item,
          hostedPagesEnvironmentVariable,
        } = checkout

        /** The secret itself stays in this deployment's environment. */
        const stripeSecret =
          process.env[
            `${hostedPagesEnvironmentVariable}_${toUpper(stripeMode)}_MODE`
          ]

        if (!stripeSecret) {
          res.status(500).json('Missing environment variable for Stripe secret')
          return
        }

        const stripe = new Stripe(stripeSecret)

        const session = await stripe.checkout.sessions.create({
          ui_mode: 'embedded',
          line_items: [
            {
              price: item,
              quantity: 1,
            },
          ],
          mode: mode,
          return_url: `${req.headers.origin}/?sessionId=${hostedPagesSessionId}&stripeSessionId={CHECKOUT_SESSION_ID}`,
        })

        res.send({ clientSecret: session.client_secret })
      } catch (err) {
        const error = err as { statusCode?: number; message: string }

        res.status(error.statusCode || 500).json(error.message)
      }
      break
    case 'GET':
      try {
        const { stripeSessionId } = req.query

        if (!stripeSessionId) {
          res.status(404).json('Missing Stripe session ID')
          return
        }

        const checkout = await checkoutOf(req.query, res)
        if (!checkout) return
        const { hostedPagesEnvironmentVariable, stripeMode } = checkout

        /** The secret itself stays in this deployment's environment. */
        const stripeSecret =
          process.env[
            `${hostedPagesEnvironmentVariable}_${toUpper(
              String(stripeMode)
            )}_MODE`
          ]

        if (!stripeSecret) {
          res
            .status(500)
            .json('Missing environment variable for Stripe secret.')
          return
        }

        const stripe = new Stripe(stripeSecret)

        const session = await stripe.checkout.sessions.retrieve(
          stripeSessionId as string
        )

        res.send({
          status: session.status,
        })
      } catch (err) {
        const error = err as { statusCode?: number; message: string }

        res.status(error.statusCode || 500).json(error.message)
      }
      break
    default:
      res.setHeader('Allow', req.method ?? '')
      res.status(405).end('Method Not Allowed')
  }
}
