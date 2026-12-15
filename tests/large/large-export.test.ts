import { mkdtempSync, openAsBlob, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { archiveEntries } from '../../src/core/archive'
import { limits } from '../../src/domain/types'
import { AnalysisSession } from '../../src/workers/session'
import { writeSyntheticExport } from './synthetic-export'

// Opt-in: CI's large-export workflow sets LARGE_EXPORT_BYTES. `npm test` skips this file.
const target = Number(process.env.LARGE_EXPORT_BYTES ?? 0)
// V8 cannot hold a string longer than this, so a package built as one string fails above it.
const maxStringLength = 2 ** 29 - 24

async function drain(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  let bytes = 0
  for (let part = await reader.read(); !part.done; part = await reader.read()) bytes += part.value.length
  return bytes
}

describe.skipIf(!target)('large export, end to end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'continuity-large-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it(`imports a ${(target / 1e9).toFixed(2)} GB synthetic export and builds the ZIP package`, async () => {
    const path = join(dir, 'conversations.json')
    const generated = writeSyntheticExport(path, target)
    const time = (label: string, started: number) => console.log(`${label}: ${((Date.now() - started) / 1000).toFixed(1)} s, rss ${Math.round(process.memoryUsage().rss / 2 ** 20)} MiB`)
    console.log('generated', JSON.stringify(generated))

    const session = new AnalysisSession()
    const file = new File([await openAsBlob(path)], 'conversations.json', { type: 'application/json' })
    let read = 0
    let started = Date.now()
    await session.run('import', { files: [file] }, undefined, p => { read = p.bytes })
    time('import', started)
    expect(read).toBe(generated.bytes)
    const report = await session.run('validate') as { counts: { conversations: number } }
    expect(report.counts.conversations).toBe(generated.conversations)

    started = Date.now()
    await session.run('confirm', { policy: {}, removal: true })
    time('confirm', started)
    started = Date.now()
    const extracted = await session.run('extract') as { total: number; unclassified: number }
    time('extract', started)
    console.log('extracted', JSON.stringify(extracted))
    expect(extracted.total).toBeGreaterThan(0)

    started = Date.now()
    const parts: ArrayBuffer[] = []
    const result = await session.run('download', { format: 'zip' }, part => {
      expect(part.byteLength).toBeLessThanOrEqual(limits.workerBytes)
      parts.push(part)
    }) as { filename: string; bytes: number }
    time('package', started)
    const zip = new Blob(parts, { type: 'application/zip' })
    expect(result.filename).toBe('continuity.zip')
    expect(zip.size).toBe(result.bytes)

    // Reread the ZIP with the importer's own reader. Streaming each member checks its size and CRC.
    const members = new Map((await archiveEntries(zip, limits)).map(e => [e.name, e]))
    expect([...members.keys()].sort()).toEqual(['continuity.json', 'continuity.md', 'manifest.json'])
    for (const entry of members.values()) expect(await drain(entry.stream())).toBe(entry.size)
    console.log('members', JSON.stringify(Object.fromEntries([...members].map(([name, e]) => [name, e.size]))))
    // Guard the fixture: the package must be too big for one string, or this test proves nothing about streaming.
    expect(members.get('continuity.json')!.size, 'Raise LARGE_EXPORT_BYTES: continuity.json must exceed V8\'s max string length').toBeGreaterThan(maxStringLength)
    const manifest = JSON.parse(await new Response(members.get('manifest.json')!.stream()).text()) as Record<string, unknown>
    expect(manifest).toBeTypeOf('object')
  }, 30 * 60_000)
})
