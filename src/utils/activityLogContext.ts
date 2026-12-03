import type { Activity } from '../types'
import {
  ActivityInputType,
  ActivityStatus,
  type HostedSessionFragment,
} from '../types/generated/types-orchestration'

/**
 * Log-safe summaries of domain objects: identifiers and status only.
 *
 * Use these instead of attaching an activity, activity list or session to a
 * log line. The full objects carry the patient (an activity's
 * `indirect_object` is the patient, by name), integrator URLs and whole form
 * definitions; none of that belongs in Sentry, and the definitions also made
 * every activity log line tens of kilobytes.
 */

interface FormIdentifiers {
  id?: string
  definition_id?: string
  release_id?: string
  questions?: Array<unknown>
}

const getFormIdentifiers = (
  activity: Activity
): FormIdentifiers | undefined => {
  const inputs = activity.inputs as
    | {
        type?: ActivityInputType
        form?: FormIdentifiers | null
        dynamicForm?: FormIdentifiers | null
      }
    | null
    | undefined

  if (inputs?.type === ActivityInputType.Form) return inputs.form ?? undefined
  if (inputs?.type === ActivityInputType.DynamicForm) {
    return inputs.dynamicForm ?? undefined
  }
  return undefined
}

export const toActivityLogContext = (
  activity: Activity | null | undefined
): Record<string, unknown> => {
  if (!activity) return { activity_id: undefined }

  const form = getFormIdentifiers(activity)

  return {
    activity_id: activity.id,
    activity_type: activity.object?.type,
    activity_name: activity.object?.name,
    activity_status: activity.status,
    ...(activity.context?.track_id && { track_id: activity.context.track_id }),
    ...(form && {
      form_id: form.id,
      form_definition_id: form.definition_id,
      form_release_id: form.release_id,
      form_display_mode: activity.form_display_mode,
      form_question_count: form.questions?.length,
    }),
  }
}

/** Ids are comma-joined so they stay a single searchable log attribute. */
export const toActivitiesLogContext = (
  activities: Array<Activity> | null | undefined
): Record<string, unknown> => {
  const list = activities ?? []
  return {
    activity_count: list.length,
    activity_ids: list.map((activity) => activity.id).join(','),
    active_activity_ids: list
      .filter((activity) => activity.status === ActivityStatus.Active)
      .map((activity) => activity.id)
      .join(','),
  }
}

type LoggableSession = Pick<
  HostedSessionFragment,
  'id' | 'pathway_id' | 'status' | 'organization_slug'
> & {
  stakeholder?: Pick<HostedSessionFragment['stakeholder'], 'id' | 'type'>
}

/**
 * Leaves out `stakeholder.name` and the integrator's `success_url` /
 * `cancel_url`, either of which can identify the patient.
 */
export const toSessionLogContext = (
  session: LoggableSession | null | undefined
): Record<string, unknown> => {
  if (!session) return { session_id: undefined }

  return {
    session_id: session.id,
    session_status: session.status,
    pathway_id: session.pathway_id,
    stakeholder_id: session.stakeholder?.id,
    stakeholder_type: session.stakeholder?.type,
    organization_slug: session.organization_slug,
  }
}
