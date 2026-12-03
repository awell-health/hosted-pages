import { useTranslation } from 'next-i18next'
import { useEffect } from 'react'
import { useHostedSession } from '../../hooks/useHostedSession'
import { toActivityLogContext } from '../../utils/activityLogContext'
import { LogEvent, logger } from '../../utils/logging'
import { Checklist } from '../Checklist'
import { ErrorPage } from '../ErrorPage'
import { Extension } from '../Extension'
import { Form } from '../Form'
import { Message } from '../Message'
import { Activity, ActivityObjectType } from './types'

export const ActivityFactory = ({ activity }: { activity?: Activity }) => {
  const { t } = useTranslation()
  const { session } = useHostedSession()

  // Keyed on the activity id, not on mount: the factory stays mounted while
  // the current activity changes, so a mount-only effect logged just the first
  // activity of each page load.
  useEffect(() => {
    logger.info(
      `Loading activity ${activity?.id} (${activity?.object.type} - ${activity?.object.name}) in UI`,
      LogEvent.ACTIVITY_LOADING,
      toActivityLogContext(activity)
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- log once per activity
  }, [activity?.id])

  switch (activity?.object.type) {
    case ActivityObjectType.Form:
      return <Form activity={activity} key={activity.id} />
    case ActivityObjectType.Message:
      return <Message activity={activity} key={activity.id} />
    case ActivityObjectType.Checklist:
      return <Checklist activity={activity} key={activity.id} />
    case ActivityObjectType.PluginAction:
      return <Extension activity={activity} key={activity.id} />
    default:
      return <ErrorPage title={t('activities.activity_not_supported')} />
  }
}
