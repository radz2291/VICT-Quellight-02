import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { unpackSelectedPersona } from '../src/lib/server/prompts/persona-source.mjs';

const packed = process.env.QUELLIGHT_IDENTITY_BUILD_VALUE;
if (!packed) throw new Error('IDENTITY_BUILD_VALUE_REQUIRED');
const identity = unpackSelectedPersona(packed);
// Use plain-text fragments that survive JavaScript string escaping.
const sample = [...new Set(identity.match(/[a-zA-Z0-9 ,.:;!?-]{48,}/g)?.map(line => line.slice(0, 48)) ?? [])];
if (!sample.length) throw new Error('IDENTITY_BUILD_SCAN_UNAVAILABLE');
const markers = [...sample, packed];
const out = new URL('../.vercel/output/', import.meta.url);
const manifest = createHash('sha256');
const client = createHash('sha256');
let staticFiles = 0;
let serverMatches = 0;

/** @param {string} directory */
function walk(directory) {
  for (const entry of readdirSync(new URL(directory, out)).sort()) {
    const path = directory + entry;
    const file = new URL(path, out);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      walk(path + '/');
      continue;
    }
    const isStatic = path.startsWith('static/');
    if (isStatic) staticFiles++;
    const data = stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file);
    if (!stat.isSymbolicLink() && (isStatic || /\.(?:[cm]?js|json|map)$/.test(path))) {
      const text = data.toString();
      const hits = markers.some(marker => text.includes(marker));
      if (hits && !path.startsWith('functions/')) throw new Error('IDENTITY_FOUND_OUTSIDE_SERVER');
      if (hits) serverMatches++;
    }
    const row = JSON.stringify([path, stat.isSymbolicLink(), createHash('sha256').update(data).digest('hex')]) + '\n';
    manifest.update(row);
    if (isStatic) client.update(row);
  }
}

walk('');
if (!staticFiles || !serverMatches) throw new Error('IDENTITY_BUILD_SCAN_INCOMPLETE');
console.log('QUELLIGHT_IDENTITY_BUILD', JSON.stringify({
  outputSha256: manifest.digest('hex'), clientSha256: client.digest('hex'), staticFiles, serverMatches,
  identitySha256: createHash('sha256').update(identity).digest('hex'), node: process.version,
}));
