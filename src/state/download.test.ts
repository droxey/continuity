import {test,assert} from "vitest";

import * as download from "./download";
test("a complete download retains every chunk including bytes above the page message limit", async () => {
  assert.strictEqual(typeof download.DownloadBuffer, "function", "chunked download assembly must exist");
  const output = new download.DownloadBuffer();
  const first = new Uint8Array(96000).fill(19);
  const rest = new Uint8Array(48000).fill(32);
  output.append(first.buffer);
  output.append(rest.buffer);
  const blob = output.finish("application/zip");
  const actual = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual(actual, new Uint8Array([...first, ...rest]));
  assert.strictEqual(blob.type, "application/zip");
});
test("cancelling an incomplete download discards its bytes and prevents a stale result", () => {
  assert.strictEqual(typeof download.DownloadBuffer, "function");
  const output = new download.DownloadBuffer();
  output.append(new Uint8Array(1024).buffer);
  output.cancel();
  assert.strictEqual(output.byteLength, 0);
  assert.throws(() => output.finish("application/json"), /cancel/i);
});
