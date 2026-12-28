// Writes ../landing — the product's introduction as plain material (text, images, claims) for whoever builds a page about it.
// While this site is up, src/copy.ts, claims.tsv and src/media.json stay the source and `npm run landing` rebuilds the folder;
// test/landing.test.ts fails when the two differ. Statements about this site itself (cookies) are left out.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_URL, COPY, NUGET_URL, SOURCE_URL, type Item, type Locale, type Point } from './src/copy';
import { SLOTS, slotFiles, type SlotId } from './src/media';

const siteDir = fileURLToPath(new URL('.', import.meta.url));
const OWN_CLAIMS = new Set(['no-cookies']);
const LOCALES: Locale[] = ['ko', 'en'];
const GUIDE_URL = `${SOURCE_URL}#readme`;

const T = {
  ko: {
    who: '누구의 어떤 일을 덜어 주나', works: '지금 되는 것', vision: '아직 되지 않는 것 (만드는 중)', links: '링크', source: '저장소', docs: '설치 · 사용 문서', api: 'API 문서(OpenAPI)', nuget: 'NuGet 패키지',
    roles: [
      ['검사 작업자', '부품을 올려놓으면 멈추는 순간 찍고 판정합니다. 셔터를 누르거나 결과를 받아 적지 않아도 됩니다.', 'capture'],
      ['검사 관리자', '모호한 건만 골라 확인하고, 문제가 생긴 날의 사진과 근거를 날짜로 찾습니다.', 'review'],
      ['전산 담당자', '판정 결과를 서명이 붙은 알림으로 받아 MES 같은 현장 시스템에 잇습니다.', 'integrate'],
    ],
    images: '화면 이미지는 모두 연출한 화면입니다. 고객 현장의 사진이 아닙니다.', status: { works: '된다', vision: '만드는 중' },
  },
  en: {
    who: 'Whose work it takes over', works: 'What works today', vision: 'What does not work yet (being built)', links: 'Links', source: 'Repository', docs: 'Install and use', api: 'API document (OpenAPI)', nuget: 'NuGet package',
    roles: [
      ['The inspector', 'Set the part down and it shoots and judges the moment the part holds still. No shutter to press, no result to write down.', 'capture'],
      ['The supervisor', 'Looks only at the unclear cases, and finds the images and reasons of a bad day by date.', 'review'],
      ['The IT staff', 'Receives each decision as a signed notification and connects it to plant systems such as an MES.', 'integrate'],
    ],
    images: 'Every screen image is staged. None is a photo from a customer site.', status: { works: 'works', vision: 'being built' },
  },
} as const;

type Said = { claim: string; text: string; roadmap?: boolean };
const mark = (s: Said) => `<!-- claim: ${s.claim} -->`;
const para = (s: Said) => `${s.text} ${mark(s)}`;
const said = (i: Item): Said => ({ claim: i.claim, text: i.body, roadmap: i.roadmap });

function article(l: Locale, title: string, parts: Said[], opts: { image?: SlotId; lines?: string[] } = {}): string {
  const states = [...new Set(parts.map(p => (p.roadmap ? T[l].status.vision : T[l].status.works)))];
  const files = opts.image ? slotFiles(opts.image).map(f => path.posix.basename(f)) : [];
  const front = ['---', `title: ${JSON.stringify(title)}`, `status: ${JSON.stringify(states.join(' · '))}`, ...(files.length ? [`images: [${files.join(', ')}]`] : []), '---'];
  const picture = opts.image ? ['', `![${SLOTS[opts.image].alt[l]}](../assets/${files.at(-1) !== undefined && SLOTS[opts.image].kind === 'video' ? files.at(-1) : files[0]})`] : [];
  return [...front, '', `# ${title}`, ...picture, '', ...(opts.lines ?? parts.map(para).flatMap(p => [p, ''])), ''].join('\n').replace(/\n+$/, '\n');
}

function articles(l: Locale): Record<string, string> {
  const c = COPY[l];
  const out: Record<string, string> = { 'overview.md': article(l, c.hero.headline, [c.hero.lede, ...c.values.items.map(said)], { image: 'hero', lines: [para(c.hero.lede), '', ...c.values.items.flatMap(i => [`## ${i.heading}`, '', para(said(i)), ''])] }) };
  for (const f of c.features) out[`${f.id}.md`] = article(l, f.heading, [f.body, ...f.points], { image: f.media });
  out['fixed-camera.md'] = article(l, c.scenarios.heading, [c.scenarios.intro, c.scenarios.edge]);
  for (const s of c.scenarios.items) out[`${s.media}.md`] = article(l, s.heading, [said(s)], { image: s.media });
  const i = c.integration;
  out['integration.md'] = article(l, i.heading, [i.body, ...i.points], { lines: [`![${i.diagram.label}](../assets/integration-${l}.svg)`, '', ...[i.body, ...i.points].flatMap((p: Point) => [para(p), ''])] });
  const list = (items: Item[]) => items.flatMap(x => [`## ${x.heading}`, '', para(said(x)), '']);
  out['deployment.md'] = article(l, c.delivery.heading, c.delivery.items.map(said), { lines: list(c.delivery.items) });
  out['getting-started.md'] = article(l, c.adoption.heading, [{ claim: c.adoption.claim, text: '' }], { lines: [`<!-- claim: ${c.adoption.claim} -->`, '', ...c.adoption.steps.flatMap((s, n) => [`${n + 1}. **${s.heading}** — ${s.body}`])] });
  const not = c.not.filter(x => !OWN_CLAIMS.has(x.claim));
  out['limits.md'] = article(l, c.notHeading, not.map(said), { lines: list(not) });
  return out;
}

function product(): string {
  const part = (l: Locale) => {
    const c = COPY[l], t = T[l];
    const all: Said[] = [...c.features.flatMap(f => [f.body, ...f.points]), c.scenarios.intro, c.scenarios.edge, ...c.scenarios.items.map(s => ({ ...said(s), text: `${s.heading} — ${s.body}` })), c.integration.body, ...c.integration.points];
    const bullets = (on: boolean) => all.filter(s => (s.roadmap === true) === on).map(s => `- ${para(s)}`);
    return [`## ${l === 'ko' ? '한국어' : 'English'}`, '', `**${c.hero.headline}**`, '', c.description, '',
      `### ${t.who}`, '', ...t.roles.map(([who, what, claim]) => `- **${who}** — ${what} <!-- claim: ${claim} -->`), '',
      `### ${t.works}`, '', ...bullets(false), '', `### ${t.vision}`, '', ...bullets(true), '', t.images, '',
      `### ${t.links}`, '', `- ${t.source}: ${SOURCE_URL}`, `- ${t.docs}: ${GUIDE_URL}`, `- ${t.api}: ${API_URL}`, `- ${t.nuget}: ${NUGET_URL}`, '', `${c.oss.text} <!-- claim: ${c.oss.claim} -->`, ''];
  };
  return ['# U-Vision', '', '<!-- Written by site/landing.ts. While site/ exists, edit its sources and run `npm run landing` there. -->', '', ...part('ko'), ...part('en')].join('\n');
}

/** The wide drawing of components/Diagram.astro as a file of its own: solid lines work today, dashed ones are being built. */
function diagram(l: Locale): string {
  const source = readFileSync(path.join(siteDir, 'src/components/Diagram.astro'), 'utf8').replaceAll('\r\n', '\n');
  const svg = /<svg class="wide"[\s\S]*?<\/svg>/.exec(source)![0];
  const d = COPY[l].integration.diagram as Record<string, string>;
  const style = `<style>text{font:500 17px system-ui,sans-serif;fill:#16202b}.strong{font-weight:700;font-size:21px}.sub,.caption text{font-size:14px;fill:#4a5866}.node rect{fill:#fff;stroke:#7b8a99;stroke-width:1.5}.engine rect{fill:#e6f1f4;stroke:#1f6f86;stroke-width:2}.link path{fill:none;stroke:#1f6f86;stroke-width:2}.planned rect,.planned path{stroke-dasharray:6 5}.tip{fill:#1f6f86}</style>`;
  return svg.replace('<svg class="wide"', '<svg xmlns="http://www.w3.org/2000/svg"').replace('aria-label={d.label}>', `aria-label="${d.label}">\n    ${style}`)
    .replace(/\{d\.(\w+)\}/g, (_, k: string) => d[k]!).replace(/^ {2}/gm, '') + '\n';
}

function claims(): string {
  const rows = readFileSync(path.join(siteDir, 'claims.tsv'), 'utf8').split(/\r?\n/).filter(r => r !== '' && !r.startsWith('#') && !OWN_CLAIMS.has(r.split('\t')[0]!));
  return ['# Every statement in this folder, its status, and the files of this repository that back it.',
    '# status: works = works today · design = how it is built · vision = being built, not available · promise = an operating commitment', ...rows, ''].join('\n');
}

function alt(): string {
  const rows = (Object.keys(SLOTS) as SlotId[]).flatMap(id => slotFiles(id).map(f => [path.posix.basename(f), SLOTS[id].origin === 'studio' ? 'staged' : 'field', SLOTS[id].alt.ko, SLOTS[id].alt.en].join('\t')));
  const drawings = LOCALES.map(l => [`integration-${l}.svg`, 'drawing', COPY.ko.integration.diagram.label, COPY.en.integration.diagram.label].join('\t'));
  return [['file', 'origin', 'alt_ko', 'alt_en'].join('\t'), ...rows, ...drawings, ''].join('\n');
}

/** Every file of the folder, by its path under landing/. */
export function landingFiles(): Map<string, string | Uint8Array> {
  const files = new Map<string, string | Uint8Array>([['product.md', product()], ['claims.tsv', claims()], ['assets/alt.tsv', alt()]]);
  for (const l of LOCALES) {
    for (const [name, text] of Object.entries(articles(l))) files.set(`${l}/${name}`, text);
    files.set(`assets/integration-${l}.svg`, diagram(l));
  }
  for (const id of Object.keys(SLOTS) as SlotId[]) for (const f of slotFiles(id)) files.set(`assets/${path.posix.basename(f)}`, readFileSync(path.join(siteDir, 'public', f)));
  return files;
}
