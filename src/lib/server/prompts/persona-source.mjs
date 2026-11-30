import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import selection from './persona-selection.json' with { type: 'json' };

export const selectedPersonaFiles = [...selection.movements, selection.editorialGuide].map(({ file }) => file);
const sha = /** @param {string | Buffer} bytes */ bytes => createHash('sha256').update(bytes).digest('hex');

/** @param {string} text */
function verifyAssembly(text) {
  if (Buffer.byteLength(text) !== selection.assembly.bytes || sha(text) !== selection.assembly.sha256) {
    throw new Error('SELECTED_PERSONA_ASSEMBLY_CHANGED');
  }
  return text;
}

/** @param {string} packed */
export function unpackSelectedPersona(packed) {
  let bytes;
  try {
    bytes = gunzipSync(Buffer.from(packed, 'base64'), { maxOutputLength: selection.assembly.bytes });
  } catch {
    throw new Error('SELECTED_PERSONA_BUILD_VALUE_INVALID');
  }
  return verifyAssembly(bytes.toString('utf8'));
}

/** Load the nine exact private source files. Editorial prefaces remain editable
 * through a separately reviewed selection revision.
 * @param {string} directory
 */
export function loadSelectedPersona(directory) {
  const contents = new Map();
  try {
    for (const source of [...selection.movements, selection.editorialGuide]) {
      const raw = readFileSync(join(directory, source.file));
      if (sha(raw) !== source.sha256) throw new Error('SELECTED_PERSONA_SOURCE_CHANGED');
      contents.set(source.file, raw);
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'SELECTED_PERSONA_SOURCE_CHANGED') throw error;
    throw new Error('SELECTED_PERSONA_UNAVAILABLE');
  }
  const text = selection.movements.map(({ file }) => {
    const raw = /** @type {Buffer} */ (contents.get(file)).toString('utf8');
    const lines = raw.split('\n');
    const delimiter = lines.findIndex(line => line.trim() === '---');
    return (delimiter === -1 ? raw : lines.slice(delimiter + 1).join('\n')).trim();
  }).join('\n\n');
  return { contents, text: verifyAssembly(text) };
}
