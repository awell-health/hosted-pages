import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Activity } from '../../types'
import { QuestionType } from '../../types/generated/types-orchestration'
import { LogEvent, logger } from '../../utils/logging'
import { useFormProgressTracking } from './useFormProgressTracking'

vi.mock('../../utils/logging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/logging')>()
  return {
    ...actual,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }
})

const required = { questionConfig: { mandatory: true } }
const optional = { questionConfig: { mandatory: false } }

const questions = [
  { id: 'intro', key: 'INTRO', questionType: QuestionType.NoInput },
  {
    id: 'q-weight',
    key: 'POIDS',
    questionType: QuestionType.Input,
    ...required,
  },
  // Height is optional, so it never counts as a required question left empty.
  {
    id: 'q-height',
    key: 'TAILLE',
    questionType: QuestionType.Input,
    ...optional,
  },
  {
    id: 'q-allergy',
    key: 'ALLERGIES_BOOL',
    questionType: QuestionType.MultipleChoice,
    ...required,
  },
  {
    id: 'q-allergy-list',
    key: 'ALLERGIES_LIST',
    questionType: QuestionType.Input,
    rule: { id: 'rule-1' },
    ...required,
  },
]

const activity = {
  id: 'act-1',
  status: 'ACTIVE',
  form_display_mode: 'REGULAR',
  object: { id: 'form-1', type: 'FORM', name: 'Pré opératoire (1/3)' },
  indirect_object: { id: 'pat-1', type: 'PATIENT', name: 'Jane Doe' },
  inputs: {
    type: 'FORM',
    form: {
      id: 'form-1',
      definition_id: 'def-1',
      release_id: 'rel-1',
      questions,
    },
  },
} as unknown as Activity

const loggedWith = (event: LogEvent) =>
  vi
    .mocked(logger.info)
    .mock.calls.filter(([, eventType]) => eventType === event)
    .map(([, , context]) => context as Record<string, unknown>)

const render = (storedAnswers = '') =>
  renderHook(() =>
    useFormProgressTracking({ activity, questions, storedAnswers })
  )

describe('useFormProgressTracking', () => {
  beforeEach(() => {
    vi.mocked(logger.info).mockClear()
  })

  it('logs FORM_VIEWED once with the form shape and restored progress', () => {
    const { rerender } = render(JSON.stringify({ 'q-weight': 70 }))
    rerender()

    const viewed = loggedWith(LogEvent.FORM_VIEWED)
    expect(viewed).toHaveLength(1)
    expect(viewed[0]).toMatchObject({
      activity_id: 'act-1',
      form_release_id: 'rel-1',
      answerable_question_count: 4,
      rule_question_count: 1,
      restored_answer_count: 1,
    })
  })

  it('reports where the patient stopped when they leave the page', () => {
    const { result } = render()

    act(() => {
      // The allergy detail question is hidden until the patient says yes.
      result.current.onRuleResults([
        { question_id: 'q-allergy-list', rule_id: 'rule-1', satisfied: false },
      ])
      result.current.onAnswersChange(JSON.stringify({ 'q-weight': 70 }))
      result.current.onAnswersChange(
        JSON.stringify({ 'q-weight': 70, 'q-height': 180 })
      )
    })

    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    const abandoned = loggedWith(LogEvent.FORM_ABANDONED)
    expect(abandoned).toHaveLength(1)
    expect(abandoned[0]).toMatchObject({
      activity_id: 'act-1',
      exit_type: 'pagehide',
      visible_question_count: 3,
      hidden_question_count: 1,
      answered_count: 2,
      unanswered_visible_count: 1,
      last_answered_question_key: 'TAILLE',
      first_unanswered_question_key: 'ALLERGIES_BOOL',
      submit_attempted: false,
    })
    expect(abandoned[0].time_on_form_ms).toEqual(expect.any(Number))
  })

  it('never logs answer values or the patient', () => {
    const { result } = render()

    act(() => {
      result.current.onAnswersChange(
        JSON.stringify({ 'q-weight': 'SECRET-ANSWER' })
      )
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    const everything = JSON.stringify(vi.mocked(logger.info).mock.calls)
    expect(everything).not.toContain('SECRET-ANSWER')
    expect(everything).not.toContain('Jane Doe')
  })

  it('does not count empty answers as answered', () => {
    const { result } = render()

    act(() => {
      result.current.onAnswersChange(
        JSON.stringify({ 'q-weight': '', 'q-height': [], 'q-allergy': null })
      )
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    expect(loggedWith(LogEvent.FORM_ABANDONED)[0]).toMatchObject({
      answered_count: 0,
      first_unanswered_question_key: 'POIDS',
    })
  })

  it('logs once even when beforeunload and pagehide both fire', () => {
    render()

    act(() => {
      window.dispatchEvent(new Event('beforeunload'))
      window.dispatchEvent(new Event('pagehide'))
    })

    const abandoned = loggedWith(LogEvent.FORM_ABANDONED)
    expect(abandoned).toHaveLength(1)
    expect(abandoned[0].exit_type).toBe('beforeunload')
  })

  it('does not report a submitted form as abandoned', () => {
    const { result, unmount } = render()

    act(() => {
      result.current.onSubmitAttempt()
      result.current.onSubmitted()
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    unmount()

    expect(loggedWith(LogEvent.FORM_ABANDONED)).toHaveLength(0)
  })

  it('flags a submit that was attempted but did not succeed', () => {
    const { result } = render()

    act(() => {
      result.current.onSubmitAttempt()
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    expect(loggedWith(LogEvent.FORM_ABANDONED)[0]).toMatchObject({
      submit_attempted: true,
    })
  })

  it('reports an unmount without a submit attempt (e.g. the activity expired)', () => {
    const { unmount } = render()
    unmount()

    expect(loggedWith(LogEvent.FORM_ABANDONED)).toEqual([
      expect.objectContaining({ exit_type: 'unmounted' }),
    ])
  })

  it('does not report an unmount while a submit is in flight', () => {
    // The activity-completed subscription can unmount the form before the
    // submit mutation resolves; that is a success, not an abandonment.
    const { result, unmount } = render()

    act(() => {
      result.current.onSubmitAttempt()
    })
    unmount()

    expect(loggedWith(LogEvent.FORM_ABANDONED)).toHaveLength(0)
  })

  it('stops listening once unmounted', () => {
    const { unmount } = render()
    unmount()
    vi.mocked(logger.info).mockClear()

    window.dispatchEvent(new Event('pagehide'))

    expect(loggedWith(LogEvent.FORM_ABANDONED)).toHaveLength(0)
  })

  it('keeps the last known visibility when rule evaluation comes back empty', () => {
    // useEvaluateFormRules resolves [] when the request fails.
    const { result } = render()

    act(() => {
      result.current.onRuleResults([
        { question_id: 'q-allergy-list', rule_id: 'rule-1', satisfied: false },
      ])
      result.current.onRuleResults([])
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    expect(loggedWith(LogEvent.FORM_ABANDONED)[0]).toMatchObject({
      hidden_question_count: 1,
    })
  })

  it('leaves answer progress out when autosave is off', () => {
    // The ui-library only reports answers when autosave is on; reporting
    // "0 answered" for those forms would be a lie.
    renderHook(() =>
      useFormProgressTracking({ activity, questions, answersObservable: false })
    )

    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    const [abandoned] = loggedWith(LogEvent.FORM_ABANDONED)
    expect(abandoned).toMatchObject({
      answers_observable: false,
      visible_question_count: 4,
    })
    expect(abandoned).not.toHaveProperty('answered_count')
    expect(abandoned).not.toHaveProperty('first_unanswered_question_key')
  })

  it('counts only required questions as required-and-unanswered', () => {
    const { result } = render()

    act(() => {
      result.current.onRuleResults([
        { question_id: 'q-allergy-list', rule_id: 'rule-1', satisfied: false },
      ])
      result.current.onAnswersChange(JSON.stringify({ 'q-weight': 70 }))
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    // Unanswered and visible: TAILLE (optional) and ALLERGIES_BOOL (required).
    expect(loggedWith(LogEvent.FORM_ABANDONED)[0]).toMatchObject({
      unanswered_visible_count: 2,
      required_unanswered_count: 1,
      first_required_unanswered_question_key: 'ALLERGIES_BOOL',
      validation_failed_count: 0,
    })
  })

  it('logs FORM_VALIDATION_FAILED with the blocking question keys and reasons', () => {
    const { result } = render()

    act(() => {
      result.current.onAnswersChange(
        JSON.stringify({ 'q-weight': 'SECRET-ANSWER' })
      )
      result.current.onValidationError([
        { id: 'q-allergy', type: 'REQUIRED', error: 'Réponse obligatoire' },
        { id: 'q-height', type: 'OUT_OF_RANGE', error: 'Hors limites' },
      ])
    })

    const [failed] = loggedWith(LogEvent.FORM_VALIDATION_FAILED)
    expect(failed).toMatchObject({
      activity_id: 'act-1',
      form_release_id: 'rel-1',
      failed_question_count: 2,
      failed_question_keys: 'ALLERGIES_BOOL,TAILLE',
      error_types: 'OUT_OF_RANGE,REQUIRED',
      validation_failure_number: 1,
      answered_count: 1,
    })
    expect(failed.time_on_form_ms).toEqual(expect.any(Number))
    // Neither the answers nor the translated message shown to the patient.
    const everything = JSON.stringify(vi.mocked(logger.info).mock.calls)
    expect(everything).not.toContain('SECRET-ANSWER')
    expect(everything).not.toContain('Réponse obligatoire')
  })

  it('numbers repeated validation failures and reports the total on leaving', () => {
    const { result } = render()

    act(() => {
      result.current.onValidationError([{ id: 'q-allergy', type: 'REQUIRED' }])
      result.current.onValidationError([{ id: 'q-allergy', type: 'REQUIRED' }])
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    expect(
      loggedWith(LogEvent.FORM_VALIDATION_FAILED).map(
        (c) => c.validation_failure_number
      )
    ).toEqual([1, 2])
    expect(loggedWith(LogEvent.FORM_ABANDONED)[0]).toMatchObject({
      validation_failed_count: 2,
      submit_attempted: false,
    })
  })

  it('does not report a form that was submitted after failing validation', () => {
    const { result, unmount } = render()

    act(() => {
      result.current.onValidationError([{ id: 'q-allergy', type: 'REQUIRED' }])
      result.current.onSubmitAttempt()
      result.current.onSubmitted()
    })
    unmount()

    expect(loggedWith(LogEvent.FORM_VALIDATION_FAILED)).toHaveLength(1)
    expect(loggedWith(LogEvent.FORM_ABANDONED)).toHaveLength(0)
  })

  it('ignores an empty validation error list and unknown question ids', () => {
    const { result } = render()

    act(() => {
      result.current.onValidationError([])
      result.current.onValidationError([{ id: 'not-in-form' }])
    })

    const failures = loggedWith(LogEvent.FORM_VALIDATION_FAILED)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({
      failed_question_count: 1,
      failed_question_keys: '',
      error_types: '',
    })
  })

  it('ignores malformed autosave data', () => {
    const { result } = render('not json')

    expect(loggedWith(LogEvent.FORM_VIEWED)[0]).toMatchObject({
      restored_answer_count: 0,
    })
    expect(() =>
      act(() => result.current.onAnswersChange('{broken'))
    ).not.toThrow()
  })
})
