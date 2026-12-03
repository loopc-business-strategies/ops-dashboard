import { describe, expect, test } from 'vitest'
import { opsEntriesPublishPatch } from './opsPayload'

describe('opsEntriesPublishPatch', () => {
  test('omits keys when responses are null so prior payload is not wiped', () => {
    expect(opsEntriesPublishPatch(null, null)).toEqual({})
  })

  test('publishes empty arrays only when API responded', () => {
    expect(opsEntriesPublishPatch({ entries: [] }, { items: [] })).toEqual({
      opsEntries: [],
      opsEntriesAll: [],
    })
  })

  test('maps entries and items from successful responses', () => {
    expect(opsEntriesPublishPatch(
      { entries: [{ id: 1 }] },
      { items: [{ id: 2 }] },
    )).toEqual({
      opsEntries: [{ id: 1 }],
      opsEntriesAll: [{ id: 2 }],
    })
  })
})
