import {expect,test} from 'vitest'
import {limits} from './types'

// Measured with a 4 GiB heap, the usual browser ceiling: 643 million characters of message text
// imported, extracted and packaged; 1.28 billion ran out of memory during extraction.
test('default limits admit a 2 GB export and keep retained text within a 4 GiB heap',()=>{
  expect(limits.inputBytes).toBeGreaterThanOrEqual(2*1024**3)
  expect(limits.jsonBytes).toBeGreaterThanOrEqual(2*1024**3)
  expect(limits.textUnits).toBeGreaterThanOrEqual(600_000_000)
  expect(limits.textUnits).toBeLessThanOrEqual(643_000_000)
})
