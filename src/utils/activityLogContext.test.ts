import { describe, expect, it } from 'vitest'
import type { Activity } from '../types'
import {
  HostedSessionStakeholderType,
  HostedSessionStatus,
} from '../types/generated/types-orchestration'
import {
  toActivitiesLogContext,
  toActivityLogContext,
  toSessionLogContext,
} from './activityLogContext'

const formActivity = {
  id: 'act-1',
  status: 'ACTIVE',
  form_display_mode: 'REGULAR',
  object: { id: 'form-1', type: 'FORM', name: 'Pré opératoire (1/3)' },
  indirect_object: { id: 'pat-1', type: 'PATIENT', name: 'Jane Doe' },
  context: { track_id: 'track-1' },
  inputs: {
    type: 'FORM',
    form: {
      id: 'form-1',
      definition_id: 'form-def-1',
      release_id: 'rel-1',
      questions: [{ id: 'q1' }, { id: 'q2' }],
    },
  },
} as unknown as Activity

const messageActivity = {
  id: 'act-2',
  status: 'DONE',
  object: { id: 'msg-1', type: 'MESSAGE', name: 'Bienvenue' },
  indirect_object: { id: 'pat-1', type: 'PATIENT', name: 'Jane Doe' },
} as unknown as Activity

describe('toActivityLogContext', () => {
  it('describes a form activity by identifiers only', () => {
    expect(toActivityLogContext(formActivity)).toEqual({
      activity_id: 'act-1',
      activity_type: 'FORM',
      activity_name: 'Pré opératoire (1/3)',
      activity_status: 'ACTIVE',
      track_id: 'track-1',
      form_id: 'form-1',
      form_definition_id: 'form-def-1',
      form_release_id: 'rel-1',
      form_display_mode: 'REGULAR',
      form_question_count: 2,
    })
  })

  it('omits form fields for other activity types', () => {
    expect(toActivityLogContext(messageActivity)).toEqual({
      activity_id: 'act-2',
      activity_type: 'MESSAGE',
      activity_name: 'Bienvenue',
      activity_status: 'DONE',
    })
  })

  it('never includes the patient', () => {
    const serialised = JSON.stringify([
      toActivityLogContext(formActivity),
      toActivityLogContext(messageActivity),
    ])
    expect(serialised).not.toContain('Jane Doe')
    expect(serialised).not.toContain('pat-1')
  })

  it('handles a missing activity', () => {
    expect(toActivityLogContext(undefined)).toEqual({ activity_id: undefined })
    expect(toActivityLogContext(null)).toEqual({ activity_id: undefined })
  })
})

describe('toActivitiesLogContext', () => {
  it('summarises a list by count and ids', () => {
    expect(toActivitiesLogContext([formActivity, messageActivity])).toEqual({
      activity_count: 2,
      activity_ids: 'act-1,act-2',
      active_activity_ids: 'act-1',
    })
  })

  it('handles an empty or missing list', () => {
    const empty = {
      activity_count: 0,
      activity_ids: '',
      active_activity_ids: '',
    }
    expect(toActivitiesLogContext([])).toEqual(empty)
    expect(toActivitiesLogContext(undefined)).toEqual(empty)
  })
})

describe('toSessionLogContext', () => {
  it('keeps identifiers and status, not names or integrator URLs', () => {
    const session = {
      id: 'sess-1',
      pathway_id: 'pw-1',
      status: HostedSessionStatus.Active,
      success_url: 'https://example.com/done?patient=Jane',
      cancel_url: 'https://example.com/cancel',
      organization_slug: 'org',
      stakeholder: {
        id: 'stk-1',
        type: HostedSessionStakeholderType.Patient,
        name: 'Jane Doe',
      },
    }

    expect(toSessionLogContext(session)).toEqual({
      session_id: 'sess-1',
      session_status: HostedSessionStatus.Active,
      pathway_id: 'pw-1',
      stakeholder_id: 'stk-1',
      stakeholder_type: HostedSessionStakeholderType.Patient,
      organization_slug: 'org',
    })
  })

  it('handles a missing session', () => {
    expect(toSessionLogContext(undefined)).toEqual({ session_id: undefined })
  })
})
