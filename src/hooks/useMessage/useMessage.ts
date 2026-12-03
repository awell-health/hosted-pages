import { useTranslation } from 'next-i18next'
import { toast } from 'react-toastify'
import {
  isGraphQLMissingAuthorizationError,
  isGraphQLRequestCancellation,
} from '../../services/graphql'
import {
  HostedSessionError,
  captureHostedSessionError,
} from '../../utils/errors'
import { toActivityLogContext } from '../../utils/activityLogContext'
import { LogEvent, logger } from '../../utils/logging'
import { HostedSessionStatus } from '../../types/generated/types-orchestration'
import { useHostedSession } from '../useHostedSession'
import type { Activity, Message } from './types'
import { useGetMessageQuery, useMarkMessageAsReadMutation } from './types'
interface UseMessageActivityHook {
  loading: boolean
  message?: Message
  error?: string
  onRead: () => Promise<void>
  refetch?: () => void
}

export const useMessage = (activity: Activity): UseMessageActivityHook => {
  const { t } = useTranslation()
  const {
    id: activity_id,
    object: { id: message_id },
  } = activity
  const [markMessageAsRead] = useMarkMessageAsReadMutation()
  const { session } = useHostedSession()

  const variables = { id: message_id }
  const { data, loading, error, refetch } = useGetMessageQuery({
    variables,
    skip: session?.status !== HostedSessionStatus.Active,
    onError: (error) => {
      if (
        isGraphQLRequestCancellation(error) ||
        isGraphQLMissingAuthorizationError(error)
      ) {
        return
      }

      const hostedSessionError = new HostedSessionError(
        'Failed to get message',
        {
          errorType: 'MESSAGE_FETCH_FAILED',
          operation: 'GetMessage',
          activityId: activity.id,
          originalError: error,
          contexts: {
            message: {
              message_id,
            },
            activity: {
              ...activity,
            },
            graphql: {
              query: 'GetMessage',
              variables: JSON.stringify(variables),
            },
          },
        }
      )
      captureHostedSessionError(hostedSessionError)
    },
  })

  const onRead = async () => {
    if (session?.status !== HostedSessionStatus.Active) {
      return
    }

    const markMessageAsReadVariables = {
      input: {
        activity_id,
      },
    }

    try {
      await markMessageAsRead({
        variables: markMessageAsReadVariables,
        context: {
          requestLifecyclePolicy: 'settle',
        },
      })
      logger.info(
        `Message ${message_id} marked as read successfully for activity ${activity.object.name}`,
        LogEvent.MESSAGE_MARKED_AS_READ,
        toActivityLogContext(activity)
      )
    } catch (error: any) {
      if (
        isGraphQLRequestCancellation(error) ||
        isGraphQLMissingAuthorizationError(error)
      ) {
        return
      }

      const hostedSessionError = new HostedSessionError(
        `Failed to mark message ${message_id} as read for activity ${activity.object.name}`,
        {
          errorType: 'MESSAGE_MARKING_AS_READ_FAILED',
          operation: 'MarkMessageAsRead',
          activityId: activity.id,
          originalError: error,
          contexts: {
            graphql: {
              query: 'MarkMessageAsRead',
              variables: JSON.stringify(markMessageAsReadVariables),
            },
          },
        }
      )
      captureHostedSessionError(hostedSessionError)
      logger.error(
        `Failed to mark message ${message_id} as read for activity ${activity.object.name}`,
        LogEvent.MESSAGE_MARKING_AS_READ_FAILED,
        {
          ...toActivityLogContext(activity),
          error: error instanceof Error ? error.message : String(error),
        }
      )
      toast.error(t('activities.message.toast_mark_as_read_error'))
    }
  }

  if (loading) {
    return {
      loading,
      onRead,
    }
  }

  if (
    error &&
    !isGraphQLRequestCancellation(error) &&
    !isGraphQLMissingAuthorizationError(error)
  ) {
    return {
      error: error.message,
      loading: false,
      onRead,
      refetch,
    }
  }

  return {
    loading,
    message: data?.message.message,
    onRead,
    refetch,
  }
}
