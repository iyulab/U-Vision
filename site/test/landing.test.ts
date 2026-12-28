import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { landingFiles } from '../landing';

const landing = fileURLToPath(new URL('../../landing/', import.meta.url));
const files = landingFiles();
const text = (v: string | Uint8Array) => (typeof v === 'string' ? v : Buffer.from(v).toString('base64'));

// `npm run landing` runs this file in the mode that writes the folder first.
if (import.meta.env.MODE === 'landing')
  for (const [name, body] of files) {
    mkdirSync(path.dirname(path.join(landing, name)), { recursive: true });
    writeFileSync(path.join(landing, name), body);
  }

describe('landing material', () => {
  it('is what the site says — run `npm run landing` after changing the copy, the claims or the pictures', () => {
    const there = readdirSync(landing, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
      .map(e => path.relative(landing, path.join(e.parentPath, e.name)).replaceAll('\\', '/'));
    expect(there.sort()).toEqual([...files.keys()].sort());
    for (const [name, body] of files) {
      const kept = readFileSync(path.join(landing, name));
      expect(typeof body === 'string' ? kept.toString('utf8').replaceAll('\r\n', '\n') === body : text(kept) === text(body), name).toBe(true);
    }
  });

  it('names only claims it lists, lists only claims it names, and links only files it holds', () => {
    const listed = String(files.get('claims.tsv')).split('\n').filter(r => r !== '' && !r.startsWith('#')).slice(1).map(r => r.split('\t')[0]);
    const pages = [...files].filter(([name]) => name.endsWith('.md'));
    const named = new Set(pages.flatMap(([, body]) => [...String(body).matchAll(/<!-- claim: ([\w-]+) -->/g)].map(m => m[1])));
    expect([...named].sort()).toEqual([...listed].sort());
    for (const [name, body] of pages)
      for (const m of String(body).matchAll(/\]\(\.\.\/(assets\/[^)]+)\)/g)) expect(files.has(m[1]!), `${name}: ${m[1]}`).toBe(true);
    for (const l of ['ko', 'en']) expect(existsSync(path.join(landing, l)), l).toBe(true);
  });
});
