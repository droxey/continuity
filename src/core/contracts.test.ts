import { expect, test } from 'vitest'
import { categories, limits } from '../domain/types'
test('offers the agreed seven categories and bounded compact worker transfer', () => {
  expect(new Set(categories).size).toBe(7)
  expect(limits.workerBytes).toBe(128 * 1024)
})
