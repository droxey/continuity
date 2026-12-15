// A minimal ZIP writer for tests. It always writes Zip64 records, which fflate does not produce.
// Entries are stored (method 0) so tests can build archives with many entries quickly.
const crcTable = Uint32Array.from({length:256}, (_,byte) => {
  for (let bit=0;bit<8;bit++) byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0)
  return byte >>> 0
})
const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff
  for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
const utf8 = new TextEncoder()

/**
 * `streamed` mimics streaming writers such as Go's archive/zip: flag 8, no local Zip64 extra,
 * zero local sizes and a data descriptor with 4-byte sizes, while the central directory saturates.
 */
export function zip64(files: Record<string, Uint8Array>, { streamed = false } = {}): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [], central: Uint8Array[] = []
  let offset = 0
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = utf8.encode(name), crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30 + nameBytes.length + (streamed ? 0 : 20)))
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 45, true); local.setUint16(6, streamed ? 0x808 : 0x800, true)
    local.setUint16(26, nameBytes.length, true)
    new Uint8Array(local.buffer).set(nameBytes, 30)
    const descriptor = new DataView(new ArrayBuffer(streamed ? 16 : 0))
    if (streamed) {
      descriptor.setUint32(0, 0x08074b50, true); descriptor.setUint32(4, crc, true)
      descriptor.setUint32(8, data.length, true); descriptor.setUint32(12, data.length, true)
    } else {
      local.setUint32(14, crc, true); local.setUint32(18, 0xffffffff, true); local.setUint32(22, 0xffffffff, true)
      local.setUint16(28, 20, true)
      const lx = 30 + nameBytes.length
      local.setUint16(lx, 1, true); local.setUint16(lx + 2, 16, true)
      local.setBigUint64(lx + 4, BigInt(data.length), true); local.setBigUint64(lx + 12, BigInt(data.length), true)
    }
    const head = new DataView(new ArrayBuffer(46 + nameBytes.length + 28))
    head.setUint32(0, 0x02014b50, true); head.setUint16(4, 45, true); head.setUint16(6, 45, true); head.setUint16(8, streamed ? 0x808 : 0x800, true)
    head.setUint32(16, crc, true); head.setUint32(20, 0xffffffff, true); head.setUint32(24, 0xffffffff, true)
    head.setUint16(28, nameBytes.length, true); head.setUint16(30, 28, true); head.setUint32(42, 0xffffffff, true)
    new Uint8Array(head.buffer).set(nameBytes, 46)
    const cx = 46 + nameBytes.length
    head.setUint16(cx, 1, true); head.setUint16(cx + 2, 24, true)
    head.setBigUint64(cx + 4, BigInt(data.length), true); head.setBigUint64(cx + 12, BigInt(data.length), true)
    head.setBigUint64(cx + 20, BigInt(offset), true)
    parts.push(new Uint8Array(local.buffer), data, new Uint8Array(descriptor.buffer))
    central.push(new Uint8Array(head.buffer))
    offset += local.byteLength + data.length + descriptor.byteLength
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0), count = central.length
  const record = new DataView(new ArrayBuffer(56 + 20 + 22))
  record.setUint32(0, 0x06064b50, true); record.setBigUint64(4, 44n, true); record.setUint16(12, 45, true); record.setUint16(14, 45, true)
  record.setBigUint64(24, BigInt(count), true); record.setBigUint64(32, BigInt(count), true)
  record.setBigUint64(40, BigInt(centralSize), true); record.setBigUint64(48, BigInt(offset), true)
  record.setUint32(56, 0x07064b50, true); record.setBigUint64(64, BigInt(offset + centralSize), true); record.setUint32(72, 1, true)
  record.setUint32(76, 0x06054b50, true); record.setUint16(84, 0xffff, true); record.setUint16(86, 0xffff, true)
  record.setUint32(88, 0xffffffff, true); record.setUint32(92, 0xffffffff, true)
  const out = new Uint8Array(offset + centralSize + record.byteLength)
  let at = 0
  for (const p of [...parts, ...central, new Uint8Array(record.buffer)]) { out.set(p, at); at += p.length }
  return out
}
