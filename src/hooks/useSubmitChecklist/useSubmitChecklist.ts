import { useTranslation } from 'next-i18next'
import { useState } from 'react'
import { toast } from 'react-toastify'
import {
  isGraphQLMissingAuthorizationError,
  isGraphQLRequestCancellation,
} from '../../services/graphql'
import {
  HostedSessionError,
  captureHostedSessionError,
  serializeError,
} from '../../utils/errors'
import { toActivityLogContext } from '../../utils/activityLogContext'
import { LogEvent, logger } from '../../utils/logging'
import { HostedSessionStatus } from '../../types/generated/types-orchestration'
import { useHostedSession } from '../useHostedSession'
import type { Activity } from './types'
import { useSubmitChecklistMutation } from './types'

interface UseChecklistHook {
  onSubmit: () => Promise<void>
  isSubmitting: boolean
}

export const useSubmitChecklist = (activity: Activity): UseChecklistHook => {
  const { t } = useTranslation()
  const { id: activity_id } = activity
  const [submitChecklist] = useSubmitChecklistMutation()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const { session } = useHostedSession()

  const onSubmit = async () => {
    if (session?.status !== HostedSessionStatus.Active) {
      return
    }

    setIsSubmitting(true)
    const variables = {
      input: {
        activity_id: activity_id,
      },
    }
    logger.info(
      `Submitting checklist for activity ${activity.object.name}`,
      LogEvent.CHECKLIST_SUBMITTING,
      toActivityLogContext(activity)
    )
    try {
      await submitChecklist({
        variables,
        context: {
          requestLifecyclePolicy: 'settle',
        },
      })
      logger.info(
        `Checklist ${activity.object.name} submitted successfully`,
        LogEvent.CHECKLIST_SUBMITTED,
        toActivityLogContext(activity)
      )
    } catch (error: any) {
      if (
        isGraphQLRequestCancellation(error) ||
        isGraphQLMissingAuthorizationError(error)
      ) {
        setIsSubmitting(false)
        return
      }

      const hostedSessionError = new HostedSessionError(
        `Failed to submit checklist for activity ${activity.object.name}`,
        {
          errorType: 'CHECKLIST_SUBMITTING_FAILED',
          operation: 'SubmitChecklist',
          activityId: activity.id,
          originalError: error,
          contexts: {
            activity: toActivityLogContext(activity),
            graphql: {
              query: 'SubmitChecklist',
            },
          },
        }
      )
      captureHostedSessionError(hostedSessionError)
      logger.error(
        `Failed to submit checklist for activity ${activity.object.name}`,
        LogEvent.CHECKLIST_SUBMITTING_FAILED,
        {
          ...toActivityLogContext(activity),
          error: serializeError(error),
        }
      )
      setIsSubmitting(false)
      toast.error(t('activities.checklist.saving_error'))
    }
  }

  return {
    onSubmit,
    isSubmitting,
  }
}
