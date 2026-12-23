/**
 * Internal link check over the built site.
 *
 * Cheap, and it catches the failure mode a generated multi-page site is most
 * prone to: a relative path that is right from one directory depth and wrong
 * from another. Nothing else in the pipeline would notice, because every page
 * still builds and every test still passes.
 *
 * Only internal links are followed. External ones are the sources' business.
 */
import { readdir, readFile } from 'node:fs/promises';
import { relative, join, normalize, posix } from 'node:path';
import { injectShell } from './build-nav.js';
import { BASE_URL } from './site-config.js';

const ROOT = 'site';

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

async function main(): Promise<number> {
  const files = await walk(ROOT);
  const present = new Set(files.map((f) => relative(ROOT, f).split(/[\\/]/).join('/')));
  const pages = files.filter((f) => f.endsWith('.html'));

  const broken: { page: string; link: string; resolved: string }[] = [];

  for (const file of pages) {
    const rel = relative(ROOT, file).split(/[\\/]/).join('/');
    const html = await readFile(file, 'utf8');
    for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const url = m[1]!;
      if (/^(?:https?:|#|mailto:|tel:|data:)/.test(url)) continue;
      const target = url.split('#')[0];
      if (!target) continue;
      const resolved = normalize(posix.join(posix.dirname(rel), target));
      if (!present.has(resolved)) broken.push({ page: rel, link: url, resolved });
    }
  }

  // site/index.html is hand-written and carries its canonical URL literally,
  // so it cannot read site-config. Assert the two agree rather than letting
  // them rot apart silently.
  const indexHtml = await readFile(`${ROOT}/index.html`, 'utf8');
  const stated = /<link rel="canonical" href="([^"]+)"/.exec(indexHtml)?.[1];
  const expected = `${BASE_URL}/`;
  const canonicalOk = stated === expected;

  // The same page carries an injected copy of the sidebar. Every other page is
  // rebuilt whole, so this is the one place an old navigation could survive.
  const sidebarOk = injectShell(indexHtml) === indexHtml;

  console.log(`Checked internal links in ${pages.length} pages (${present.size} files)`);
  if (!canonicalOk) {
    console.log(`  BROKEN  site/index.html canonical is "${stated}", expected "${expected}"`);
    console.log('          update it, or set SITE_URL to match.');
  }
  if (!sidebarOk) {
    console.log('  STALE   site/index.html does not carry the current sidebar from scripts/shell.ts');
    console.log('          run `npm run build:nav`.');
  }
  // data/ is staged by the deploy job and absent in a local build, so a link
  // to it is expected to be missing here and must not fail the check.
  const real = broken.filter((b) => !b.resolved.startsWith('data/'));
  const staged = broken.length - real.length;

  if (real.length) {
    for (const b of real) console.log(`  BROKEN  ${b.page} -> ${b.link}  (resolves to ${b.resolved})`);
  }
  if (staged) console.log(`  ${staged} link(s) into data/, which the deploy job stages. Not checked here.`);

  if (real.length || !canonicalOk || !sidebarOk) {
    console.log(`\n${real.length} broken link(s)${canonicalOk ? '' : ' and a stale canonical URL'}${sidebarOk ? '' : ' and a stale sidebar'}.`);
    return 1;
  }
  console.log('All internal links resolve.');
  return 0;
}

main()
  .then((c) => process.exit(c))
  .catch((e) => {
    console.error(e);
    process.exit(2);
  });
