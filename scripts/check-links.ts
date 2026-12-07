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
import { relative, dirname, join, normalize, posix } from 'node:path';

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

  console.log(`Checked internal links in ${pages.length} pages (${present.size} files)`);
  if (broken.length) {
    for (const b of broken) console.log(`  BROKEN  ${b.page} -> ${b.link}  (resolves to ${b.resolved})`);
    console.log(`\n${broken.length} broken link(s).`);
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
