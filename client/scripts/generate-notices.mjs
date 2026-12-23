// Writes public/third-party-notices.txt: every third-party component the engine image, the UVision.Hosting package and
// the PWA carry, with the license text or copyright line each one ships. The PWA serves the file, so the embedded client,
// the NuGet package and the container images all have the same copy. U-Vision's own license goes next to it as license.txt.
//
// Inputs are what was actually resolved, not a hand-kept list: the runtime part of package-lock.json, and the restore
// result of server/src/UVision.Api (run `dotnet restore src/UVision.Api` in server/ first).
//
//   npm run generate:notices
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const client = join(dirname(fileURLToPath(import.meta.url)), '..')
const server = join(client, '..', 'server')
const output = join(client, 'public', 'third-party-notices.txt')

const read = (path) =>
  readFileSync(path, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()
const filesLike = (dir, pattern) => readdirSync(dir).filter((f) => pattern.test(f)).sort()
const LICENSE = /^licen[sc]e(\.|$)/i
const NOTICE = /^(notice|third-party-notices)(\.|$)/i

/** @type {{ name: string, version: string, license: string, copyright: string, ownLicense: boolean, texts: string[] }[]} */
const components = []

// --- npm: what the build puts into the shipped files
const lock = JSON.parse(read(join(client, 'package-lock.json'))).packages
// Build tools whose own code ends up in the output. The service worker names the workbox modules it holds; a module that
// is not listed here stops the script.
const emitted = ['tailwindcss', 'vite-plugin-pwa', 'workbox-core', 'workbox-precaching', 'workbox-routing', 'workbox-strategies']
const wwwroot = join(server, 'src', 'UVision.Hosting', 'wwwroot')
for (const file of filesLike(wwwroot, /\.js$/)) {
  for (const [, module] of read(join(wwwroot, file)).matchAll(/workbox:([a-z-]+):/g)) {
    if (!emitted.includes(`workbox-${module}`)) throw new Error(`${file} holds workbox-${module}: add it to 'emitted'`)
  }
}
for (const [path, entry] of Object.entries(lock)) {
  const name = path.split('node_modules/').at(-1)
  if (!path || name.startsWith('@types/') || (entry.dev && !emitted.includes(name))) continue
  const dir = join(client, path)
  if (!existsSync(dir)) throw new Error(`${path} is not installed: run 'npm ci'`)
  components.push({
    name,
    version: entry.version,
    license: entry.license.startsWith('SEE LICENSE') ? 'see text' : entry.license,
    copyright: '',
    ownLicense: filesLike(dir, LICENSE).length > 0,
    texts: [...filesLike(dir, LICENSE), ...filesLike(dir, NOTICE)].map((f) => read(join(dir, f))),
  })
}
const zxing = components.find((c) => c.name === 'zxing-wasm')
if (zxing) {
  components.push({
    name: 'zxing-cpp (compiled into zxing-wasm)',
    version: `as pinned by zxing-wasm ${zxing.version}`,
    license: 'Apache-2.0',
    copyright: 'The ZXing-C++ and ZXing authors, https://github.com/zxing-cpp/zxing-cpp',
    ownLicense: false,
    texts: [],
  })
}

// --- NuGet: what the engine host resolves (it references UVision.Hosting, so this covers both)
const assetsPath = join(server, 'src', 'UVision.Api', 'obj', 'project.assets.json')
if (!existsSync(assetsPath)) throw new Error("no restore result: run 'dotnet restore src/UVision.Api' in server/")
const assets = JSON.parse(read(assetsPath))
const folders = Object.keys(assets.packageFolders)
for (const [id, library] of Object.entries(assets.libraries)) {
  if (library.type !== 'package') continue
  const [name, version] = id.split('/')
  const dir = folders.map((f) => join(f, library.path)).find(existsSync)
  if (!dir) throw new Error(`${id} is not in the package folder: restore again`)
  const spec = read(join(dir, filesLike(dir, /\.nuspec$/)[0]))
  const field = (tag) => spec.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`))?.[1].trim() ?? ''
  const isExpression = /<license type="expression"/.test(spec)
  const texts = [...filesLike(dir, LICENSE), ...filesLike(dir, NOTICE)].map((f) => read(join(dir, f)))
  if (!isExpression && filesLike(dir, LICENSE).length === 0) throw new Error(`${id} names no license expression and ships no license file`)
  components.push({
    name,
    version,
    license: isExpression ? field('license') : 'see text',
    copyright: (field('copyright') || field('authors')).replaceAll('&#169;', '©').replaceAll('&amp;', '&'),
    ownLicense: filesLike(dir, LICENSE).length > 0,
    texts,
  })
}

// --- license texts for components that ship only an identifier
const conditions = {
  MIT: `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`,
  'BSD-2-Clause': `Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
   disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
   disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`,
  // The full Apache text comes from a package that ships it.
  'Apache-2.0': components.flatMap((c) => c.texts).find((t) => /^Apache License\s+Version 2\.0/.test(t)),
}

components.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1))
const rule = '='.repeat(100)
const title = (c) => `${c.name} ${c.version}`

/** Same text once, with every component it belongs to. */
const byText = new Map()
const byIdentifier = new Map()
for (const c of components) {
  for (const text of c.texts) byText.set(text, [...(byText.get(text) ?? []), title(c)])
  if (c.ownLicense) continue
  if (!conditions[c.license]) throw new Error(`${title(c)}: no text for license '${c.license}' — add it to 'conditions'`)
  byIdentifier.set(c.license, [...(byIdentifier.get(c.license) ?? []), c])
}

const sections = [
  `U-Vision third-party notices

U-Vision itself is licensed under AGPL-3.0-or-later: https://github.com/iyulab/U-Vision
The components below are distributed with it under their own licenses. The container image is also built on the .NET
runtime base image, which carries its own notices.

Generated by client/scripts/generate-notices.mjs. Do not edit.`,
  `Components\n\n${components.map((c) => `${title(c)} - ${c.license}`).join('\n')}`,
  ...[...byIdentifier].sort(([a], [b]) => (a < b ? -1 : 1)).map(([license, list]) =>
    `${license}\n\n${list.map((c) => `${title(c)}${c.copyright ? ` - ${c.copyright}` : ''}`).join('\n')}\n\n${conditions[license]}`),
  ...[...byText].map(([text, names]) => `${names.join('\n')}\n\n${text}`),
]
// The byte order mark makes a browser read the file as UTF-8 when the server sends no charset.
writeFileSync(output, `\uFEFF${sections.join(`\n\n${rule}\n\n`)}\n`)
copyFileSync(join(client, '..', 'LICENSE'), join(client, 'public', 'license.txt'))
console.log(`${components.length} components, ${sections.length} sections -> ${output}`)
