import { InMemoryCache, gql } from '@apollo/client'
import { describe, expect, it } from 'vitest'
import { typePolicies } from './typePolicies'

// Mirrors the real query this app sends for a session's activities -- see
// src/hooks/useSessionActivities/graphql/GetHostedSessionActivities.graphql,
// Activity.graphql and Form.graphql. Question/Option ids are form-authoring
// identifiers (often legacy-imported classification codes), unique only
// within their own question's option set (or question's own form) -- not
// globally.
const GET_HOSTED_SESSION_ACTIVITIES_QUERY = gql`
  query GetHostedSessionActivities {
    hostedSessionActivities {
      success
      activities {
        __typename
        id
        inputs {
          type
          ... on FormActivityInputs {
            form {
              __typename
              id
              questions {
                __typename
                id
                title
                options {
                  __typename
                  id
                  label
                }
              }
            }
          }
        }
      }
    }
  }
`

type HostedSessionActivitiesResult = {
  hostedSessionActivities: {
    success: boolean
    activities: Array<{
      id: string
      inputs: {
        type: string
        form?: {
          id: string
          questions: Array<{
            id: string
            title: string
            options: Array<{ id: string; label: string }>
          }>
        }
      }
    }>
  }
}

const readActivities = (cache: InMemoryCache) =>
  cache.readQuery<HostedSessionActivitiesResult>({
    query: GET_HOSTED_SESSION_ACTIVITIES_QUERY,
  })?.hostedSessionActivities.activities

describe('typePolicies', () => {
  describe('Option / Question normalization', () => {
    it('keeps each option label scoped to its own question, even when option ids collide across questions in the same form', () => {
      const cache = new InMemoryCache({ typePolicies })

      cache.writeQuery({
        query: GET_HOSTED_SESSION_ACTIVITIES_QUERY,
        data: {
          hostedSessionActivities: {
            success: true,
            activities: [
              {
                __typename: 'Activity',
                id: 'activity-1',
                inputs: {
                  __typename: 'FormActivityInputs',
                  type: 'FORM',
                  form: {
                    __typename: 'Form',
                    id: 'Dyo0HZ0GpXw4',
                    questions: [
                      {
                        __typename: 'Question',
                        id: 'serviceType',
                        title: 'What service type are you requesting?',
                        options: [
                          {
                            __typename: 'Option',
                            id: '1',
                            label: 'Off Site Services',
                          },
                          {
                            __typename: 'Option',
                            id: '14',
                            label: 'On Site Specialty Clinic',
                          },
                        ],
                      },
                      {
                        __typename: 'Question',
                        id: 'SpecialtyType_OfficeVisits',
                        title: 'What is the specialty type for this request?',
                        options: [
                          { __typename: 'Option', id: '1', label: 'Audiology' },
                          {
                            __typename: 'Option',
                            id: '204',
                            label: 'Behavioral Health',
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      })

      const [activity] = readActivities(cache) ?? []
      const serviceType = activity?.inputs.form?.questions.find(
        (q) => q.id === 'serviceType'
      )
      const specialtyType = activity?.inputs.form?.questions.find(
        (q) => q.id === 'SpecialtyType_OfficeVisits'
      )

      expect(serviceType?.options.find((o) => o.id === '1')?.label).toEqual(
        'Off Site Services'
      )
      expect(specialtyType?.options.find((o) => o.id === '1')?.label).toEqual(
        'Audiology'
      )
    })

    it('keeps a question (title, options) scoped to its own form, even when question ids collide across different activities/forms', () => {
      const cache = new InMemoryCache({ typePolicies })

      cache.writeQuery({
        query: GET_HOSTED_SESSION_ACTIVITIES_QUERY,
        data: {
          hostedSessionActivities: {
            success: true,
            activities: [
              {
                __typename: 'Activity',
                id: 'activity-1',
                inputs: {
                  __typename: 'FormActivityInputs',
                  type: 'FORM',
                  form: {
                    __typename: 'Form',
                    id: 'formA',
                    questions: [
                      {
                        __typename: 'Question',
                        id: 'serviceType',
                        title: 'Where was the service delivered?',
                        options: [
                          {
                            __typename: 'Option',
                            id: '1',
                            label: 'Off Site Services',
                          },
                        ],
                      },
                    ],
                  },
                },
              },
              {
                __typename: 'Activity',
                id: 'activity-2',
                inputs: {
                  __typename: 'FormActivityInputs',
                  type: 'FORM',
                  form: {
                    __typename: 'Form',
                    id: 'formB',
                    questions: [
                      {
                        __typename: 'Question',
                        id: 'serviceType',
                        title: 'What type of visit is this?',
                        options: [
                          {
                            __typename: 'Option',
                            id: '1',
                            label: 'Office Visit',
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      })

      const [firstActivity, secondActivity] = readActivities(cache) ?? []
      const questionA = firstActivity?.inputs.form?.questions.find(
        (q) => q.id === 'serviceType'
      )
      const questionB = secondActivity?.inputs.form?.questions.find(
        (q) => q.id === 'serviceType'
      )

      expect(questionA?.title).toEqual('Where was the service delivered?')
      expect(questionA?.options[0]?.label).toEqual('Off Site Services')

      expect(questionB?.title).toEqual('What type of visit is this?')
      expect(questionB?.options[0]?.label).toEqual('Office Visit')
    })
  })
})
