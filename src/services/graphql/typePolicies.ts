import type { TypePolicies } from '@apollo/client'

// IMPORTANT
// Question and Option ids are form-authoring identifiers (often short,
// human-chosen, or legacy-imported classification codes), not globally
// unique. The same id can legitimately mean different things in different
// questions, or different forms. Without this, Apollo's default
// `__typename:id` cache key merges those into a single entity, so one
// question's option label (or a question's own fields) can silently leak
// into another question/form that happens to reuse the same id. Treat them
// as values embedded in their parent instead of independently normalized
// entities.
export const typePolicies: TypePolicies = {
  Question: {
    keyFields: false,
  },
  Option: {
    keyFields: false,
  },
}
