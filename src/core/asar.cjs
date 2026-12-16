'use strict';

const fs = require('./archive-fs.cjs');
const crypto = require('node:crypto');

// ASAR uses two Chromium pickle buffers: a header-size pickle and a JSON pickle.
// Preserve all existing payload bytes, unpacked flags, symlinks, and integrity
// records; append replacements and recalculate only the changed records.
function parseArchive(file) {
  const buffer = fs.readFileSync(file);
  if (buffer.length < 16 || buffer.readUInt32LE(0) !== 4) throw new Error('Invalid ASAR archive.');
  const headerSize = buffer.readUInt32LE(4);
  const jsonSize = buffer.readUInt32LE(12);
  const payloadOffset = 8 + headerSize;
  if (headerSize < 8 || payloadOffset > buffer.length || jsonSize > headerSize - 8) throw new Error('Invalid ASAR header size.');
  const header = JSON.parse(buffer.subarray(16, 16 + jsonSize).toString('utf8'));
  if (!header.files) throw new Error('ASAR directory is missing.');
  return { buffer, header, payloadOffset };
}

function entry(header, name, create = false) {
  const parts = name.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes('\\'))) throw new Error('Invalid ASAR path.');
  let node = header;
  for (const part of parts) {
    if (create) {
      node.files ||= {};
      node.files[part] ||= {};
    }
    node = node.files?.[part];
    if (!node) throw new Error(`Missing archive entry: ${name}`);
  }
  return node;
}

function readEntry(archive, name) {
  const node = entry(archive.header, name);
  if (node.unpacked || node.link || node.files) throw new Error(`Expected a packed regular file: ${name}`);
  const offset = Number(node.offset);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(node.size) || node.size < 0 || archive.payloadOffset + offset + node.size > archive.buffer.length) {
    throw new Error(`Invalid archive offset: ${name}`);
  }
  return archive.buffer.subarray(archive.payloadOffset + offset, archive.payloadOffset + offset + node.size);
}

function integrity(bytes) {
  const blockSize = 4 * 1024 * 1024;
  const hash = data => crypto.createHash('sha256').update(data).digest('hex');
  const blocks = [];
  for (let i = 0; i < bytes.length; i += blockSize) blocks.push(hash(bytes.subarray(i, i + blockSize)));
  return { algorithm: 'SHA256', hash: hash(bytes), blockSize, blocks };
}

function rewriteArchive(source, destination, replacements) {
  const archive = parseArchive(source);
  const payloads = [archive.buffer.subarray(archive.payloadOffset)];
  let offset = payloads[0].length;
  for (const [name, contents] of Object.entries(replacements)) {
    const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');
    const node = entry(archive.header, name, true);
    if (node.unpacked || node.link || node.files) throw new Error(`Cannot replace non-file entry: ${name}`);
    Object.assign(node, { offset: String(offset), size: bytes.length, integrity: integrity(bytes) });
    payloads.push(bytes);
    offset += bytes.length;
  }
  const json = Buffer.from(JSON.stringify(archive.header));
  const padded = Math.ceil((json.length + 4) / 4) * 4;
  const pickle = Buffer.alloc(4 + padded);
  pickle.writeUInt32LE(padded, 0);
  pickle.writeUInt32LE(json.length, 4);
  json.copy(pickle, 8);
  const prefix = Buffer.alloc(8);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(pickle.length, 4);
  fs.writeFileSync(destination, Buffer.concat([prefix, pickle, ...payloads]), { flag: 'wx' });
  return { files: Object.keys(replacements), bytes: fs.statSync(destination).size };
}

module.exports = { parseArchive, readEntry, rewriteArchive, integrity };
