import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { createZip } from '../src/zip.mjs';

function readZip(buffer) {
  let end = -1;
  for (let index = buffer.length - 22; index >= 0; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new Error('no end of central directory');
  const count = buffer.readUInt16LE(end + 10);
  const offset = buffer.readUInt32LE(end + 16);
  const entries = [];
  let cursor = offset;
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50, 'central header signature');
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const payload = buffer.subarray(start, start + compressedSize);
    const data = method === 8 ? inflateRawSync(payload) : payload;
    assert.equal(data.length, size, `${name} size matches`);
    entries.push({ name, method, data });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

test('zip round-trips names and contents with deflate', () => {
  const text = 'frame one\n'.repeat(200);
  const zip = createZip([
    { name: 'report.md', data: text },
    { name: 'raw/data.json', data: Buffer.from('{"ok":true}') },
    { name: 'empty.txt', data: '' },
  ]);
  const entries = readZip(zip);
  assert.deepEqual(entries.map((entry) => entry.name), ['report.md', 'raw/data.json', 'empty.txt']);
  assert.equal(entries[0].data.toString(), text);
  assert.equal(entries[0].method, 8, 'repetitive text is deflated');
  assert.equal(entries[1].data.toString(), '{"ok":true}');
  assert.equal(entries[2].data.length, 0);
});

test('the same entries produce byte-identical archives', () => {
  const entries = () => [
    { name: 'a.txt', data: 'alpha' },
    { name: 'dir/b.txt', data: 'beta'.repeat(100) },
  ];
  assert.deepEqual(createZip(entries()), createZip(entries()));
});

test('a name with unicode survives the UTF-8 flag', () => {
  const zip = createZip([{ name: 'ünïcode/данные.txt', data: 'ok' }]);
  const entries = readZip(zip);
  assert.equal(entries[0].name, 'ünïcode/данные.txt');
  assert.equal(zip.readUInt16LE(6) & 0x0800, 0x0800, 'UTF-8 flag is set');
});
