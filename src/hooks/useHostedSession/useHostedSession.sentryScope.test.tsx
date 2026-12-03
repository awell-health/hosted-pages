/**
 * What useHostedSession puts on the Sentry scope rides on every error event
 * for the rest of the session, so it must identify the session without
 * identifying the patient: no stakeholder name, no integrator URLs (which
 * integrators may build from patient identifiers).
 */
import * as Sentry from '@sentry/nextjs'
import { act, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CANCEL_URL,
  SESSION_ID,
  SUCCESS_URL,
  buildHostedSessionQueryData,
  renderHostedSession,
} from '../../../test/hostedSessionHarness'
import { HostedSessionStatus } from '../../types/generated/types-orchestration'

vi.mock('@sentry/nextjs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/nextjs')>()
  return {
    ...actual,
    setTags: vi.fn(),
    setContext: vi.fn(),
    setExtras: vi.fn(),
  }
})

describe('useHostedSession Sentry scope', () => {
  let unmount: (() => void) | undefined

  afterEach(() => {
    unmount?.()
  })

  it('identifies the session without the stakeholder name or integrator URLs', async () => {
    const harness = renderHostedSession()
    unmount = harness.unmount

    await waitFor(() =>
      expect(
        harness.fetchController.pendingFor('GetHostedSession')
      ).toHaveLength(1)
    )
    await act(async () => {
      harness.fetchController.pendingFor('GetHostedSession')[0].resolve({
        data: buildHostedSessionQueryData(HostedSessionStatus.Active),
      })
    })
    await waitFor(() => expect(Sentry.setExtras).toHaveBeenCalled())

    const scope = JSON.stringify([
      vi.mocked(Sentry.setTags).mock.calls,
      vi.mocked(Sentry.setContext).mock.calls,
      vi.mocked(Sentry.setExtras).mock.calls,
    ])

    expect(scope).toContain(SESSION_ID)
    expect(scope).not.toContain('Test Patient')
    expect(scope).not.toContain(SUCCESS_URL)
    expect(scope).not.toContain(CANCEL_URL)
  })
})
