import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { jsonFile, record } from '../core/fixtures/records';
import { AnalysisSession } from '../../src/workers/session';

// Pins the exact JSON package bytes and the paged preview for a fixed export, so
// memory work on the preview path cannot change what the user sees or downloads.
// Some sources change under the policy and some do not.
const records = [
  record('I prefer concise replies.\n\nAlways write to casey@example.invalid before Friday.', 'first'),
  record('We decided to adopt Postgres for the ledger module.\n\nThe lantern glows at dusk.', 'second'),
  record('Always mention Casey Vale in the weekly summary.\n\nI need to finish the draft for Casey Vale.', 'third'),
  record('Our project tracks the release train.\n\nI prefer numbered steps.', 'fourth'),
  // Long enough that the preview takes more than one page.
  record('Always keep the lantern log: ' + 'lantern glows at dusk, '.repeat(800) + 'end.', 'fifth'),
];
const policy = { terms: [{ value: 'Casey Vale', category: 'PD-001', decision: { action: 'replace', replacement: 'Person A' } }] };
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

type Preview = { excerpt: string; nextOffset: number | null; bytes: number };

it.each([
  [true,
    '10ae29ac447213daa94218a20b4e5846a50f609e22bd26fcd56af03b7fe1402e',
    '880c197ce4590be5fb62e8d0d191d976f97ecc605fe37fdc7225407007bab440'],
  [false,
    'eabe5f3334bb6fd2d3e32a456d484a148763fc83f60d4719e6e946cb00ca4b40',
    '7c247c6c69dd6953d6301c4ba07485f58d8bfaee040b63b68720b639bfce66cb'],
])('keeps the JSON preview and download bytes for removal=%s', async (removal, expected, expectedMarkdown) => {
  const s = new AnalysisSession();
  await s.run('import', { files: [jsonFile('conversations.json', records)] });
  await s.run('confirm', { policy, removal });
  await s.run('extract');
  let text = '', offset: number | null = 0, bytes = 0, pages = 0;
  while (offset !== null) {
    const preview = await s.run('packagePreview', { format: 'json', offset }) as Preview;
    text += preview.excerpt; offset = preview.nextOffset; bytes = preview.bytes; pages++;
  }
  const { file } = await s.run('download', { format: 'json' }) as { file: Blob };
  const downloaded = new Uint8Array(await file.arrayBuffer());
  expect(pages).toBeGreaterThan(1);
  expect(bytes).toBe(downloaded.length);
  expect(text).toBe(new TextDecoder().decode(downloaded));
  expect(sha256(downloaded)).toBe(expected);
  // The Markdown file reads the same projection, so pin it too.
  const markdown = (await s.run('download', { format: 'markdown' }) as { file: Blob }).file;
  expect(sha256(new Uint8Array(await markdown.arrayBuffer()))).toBe(expectedMarkdown);
});
