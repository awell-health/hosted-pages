import { useEffect, useMemo, useRef } from 'react'
import type { Activity } from '../../types'
import {
  QuestionType,
  type QuestionRuleResult,
} from '../../types/generated/types-orchestration'
import { toActivityLogContext } from '../../utils/activityLogContext'
import { LogEvent, logger } from '../../utils/logging'

/**
 * Tells us *where* in a form a patient gives up, without ever logging what
 * they answered.
 *
 * Before this, an abandoned form looked like "opened the form, left the page"
 * and nothing more: no way to tell a patient who stalled on question 3 from one
 * who answered 40 questions and could not get past validation.
 *
 * Only question keys (form-definition data, e.g. `POIDS`), error types and
 * counts are logged. Answer values stay in memory and are never attached to a
 * log; neither is the translated error message shown to the patient.
 */

interface TrackedQuestion {
  id: string
  key: string
  questionType?: QuestionType | null
  rule?: unknown
  questionConfig?: { mandatory?: boolean | null } | null
}

/** The ui-library's `FormError`, narrowed to what we log. */
export interface ValidationError {
  id: string
  /** Locale-independent reason, e.g. `REQUIRED`. Older ui-library versions omit it. */
  type?: string
  /** The translated message shown to the patient. Never logged. */
  error?: string
}

interface UseFormProgressTrackingParams {
  activity: Activity
  questions: ReadonlyArray<TrackedQuestion>
  /** The autosaved answers the form is restored from (JSON, may be empty). */
  storedAnswers?: string
  /**
   * Whether answer changes reach us. The ui-library only calls
   * `onAnswersChange` when autosave is on; without it, answer counts would
   * read as zero, so they are left out instead.
   */
  answersObservable?: boolean
}

export interface FormProgressTracker {
  /** Pass the ui-library's `onAnswersChange` payload (JSON of answers by question id). */
  onAnswersChange: (answers: string) => void
  /** Pass every result of `evaluateDisplayConditions`. */
  onRuleResults: (results: ReadonlyArray<QuestionRuleResult>) => void
  /**
   * Pass the ui-library's `onValidationError` payload: validation stopped the
   * patient (submit on a traditional form, next/submit on a conversational one).
   */
  onValidationError: (errors: ReadonlyArray<ValidationError>) => void
  onSubmitAttempt: () => void
  onSubmitted: () => void
}

type ExitType = 'beforeunload' | 'pagehide' | 'unmounted'

const isAnswered = (value: unknown): boolean => {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

/** Parses autosave JSON into `{ questionId: serialisedValue }` for answered questions. */
const parseAnswers = (answers: string | undefined): Map<string, string> => {
  if (!answers) return new Map()
  try {
    const parsed: unknown = JSON.parse(answers)
    if (typeof parsed !== 'object' || parsed === null) return new Map()
    return new Map(
      Object.entries(parsed as Record<string, unknown>)
        .filter(([, value]) => isAnswered(value))
        .map(([id, value]) => [id, JSON.stringify(value)])
    )
  } catch {
    return new Map()
  }
}

export const useFormProgressTracking = ({
  activity,
  questions,
  storedAnswers,
  answersObservable = true,
}: UseFormProgressTrackingParams): FormProgressTracker => {
  // Description blocks (NO_INPUT) cannot be answered, so they never count.
  const answerable = useMemo(
    () => questions.filter((q) => q.questionType !== QuestionType.NoInput),
    [questions]
  )

  const startedAt = useRef(Date.now())
  const answers = useRef(parseAnswers(storedAnswers))
  const hiddenIds = useRef(new Set<string>())
  const lastAnsweredId = useRef<string | undefined>(undefined)
  const submitAttempted = useRef(false)
  const validationFailures = useRef(0)
  const submitted = useRef(false)
  const reported = useRef(false)

  // Read through a ref so the listeners below are registered once per form.
  const latest = useRef({ activity, answerable, answersObservable })
  latest.current = { activity, answerable, answersObservable }

  const progressContext = () => {
    const { answerable: tracked, answersObservable: observable } =
      latest.current
    const visible = tracked.filter((q) => !hiddenIds.current.has(q.id))
    const shape = {
      answers_observable: observable,
      visible_question_count: visible.length,
      hidden_question_count: tracked.length - visible.length,
    }
    if (!observable) return shape

    const answered = visible.filter((q) => answers.current.has(q.id))
    const requiredUnanswered = visible.filter(
      (q) => q.questionConfig?.mandatory && !answers.current.has(q.id)
    )
    const keyOf = (id?: string) => tracked.find((q) => q.id === id)?.key

    return {
      ...shape,
      answered_count: answered.length,
      unanswered_visible_count: visible.length - answered.length,
      required_unanswered_count: requiredUnanswered.length,
      last_answered_question_key: keyOf(lastAnsweredId.current),
      first_unanswered_question_key: visible.find(
        (q) => !answers.current.has(q.id)
      )?.key,
      first_required_unanswered_question_key: requiredUnanswered[0]?.key,
    }
  }

  const reportAbandoned = (exitType: ExitType) => {
    if (submitted.current || reported.current) return
    reported.current = true

    logger.info('Form abandoned', LogEvent.FORM_ABANDONED, {
      ...toActivityLogContext(latest.current.activity),
      exit_type: exitType,
      time_on_form_ms: Date.now() - startedAt.current,
      submit_attempted: submitAttempted.current,
      validation_failed_count: validationFailures.current,
      ...progressContext(),
    })
  }

  const reportValidationFailed = (errors: ReadonlyArray<ValidationError>) => {
    if (errors.length === 0) return
    validationFailures.current += 1

    const { answerable: tracked } = latest.current
    // Joined into one attribute each, so they stay filterable in Sentry.
    const keys = errors
      .map((e) => tracked.find((q) => q.id === e.id)?.key)
      .filter((key): key is string => Boolean(key))
    const types = Array.from(
      new Set(errors.map((e) => e.type).filter(Boolean))
    ).sort()

    logger.info('Form validation failed', LogEvent.FORM_VALIDATION_FAILED, {
      ...toActivityLogContext(latest.current.activity),
      failed_question_count: errors.length,
      failed_question_keys: keys.join(','),
      error_types: types.join(','),
      validation_failure_number: validationFailures.current,
      time_on_form_ms: Date.now() - startedAt.current,
      ...progressContext(),
    })
  }

  // Latest version for the memoised tracker below.
  const reportValidationFailedRef = useRef(reportValidationFailed)
  reportValidationFailedRef.current = reportValidationFailed

  // Latest version for the listeners, which are registered once.
  const reportAbandonedRef = useRef(reportAbandoned)
  reportAbandonedRef.current = reportAbandoned

  useEffect(() => {
    logger.info('Form viewed', LogEvent.FORM_VIEWED, {
      ...toActivityLogContext(activity),
      answerable_question_count: answerable.length,
      rule_question_count: answerable.filter((q) => q.rule).length,
      restored_answer_count: answers.current.size,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per form instance
  }, [])

  useEffect(() => {
    // `beforeunload` is unreliable on mobile (iOS rarely fires it), so we also
    // listen for `pagehide`. Both fire before the page turns hidden, which is
    // when the Sentry SDK flushes its log buffer.
    const onBeforeUnload = () => reportAbandonedRef.current('beforeunload')
    const onPageHide = () => reportAbandonedRef.current('pagehide')
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
      // An unmount during a submit is the activity completing, not the
      // patient leaving.
      if (!submitAttempted.current) reportAbandonedRef.current('unmounted')
    }
  }, [])

  return useMemo<FormProgressTracker>(
    () => ({
      onAnswersChange: (raw) => {
        const next = parseAnswers(raw)
        for (const [id, value] of Array.from(next)) {
          if (answers.current.get(id) !== value) lastAnsweredId.current = id
        }
        answers.current = next
      },
      onRuleResults: (results) => {
        // A form with rules always yields results; an empty list means the
        // evaluation failed (useEvaluateFormRules resolves [] on error).
        if (results.length === 0) return
        hiddenIds.current = new Set(
          results.filter((r) => !r.satisfied).map((r) => r.question_id)
        )
      },
      onValidationError: (errors) => {
        reportValidationFailedRef.current(errors)
      },
      onSubmitAttempt: () => {
        submitAttempted.current = true
      },
      onSubmitted: () => {
        submitted.current = true
      },
    }),
    []
  )
}
