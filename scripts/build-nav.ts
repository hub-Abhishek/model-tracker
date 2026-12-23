/**
 * Write the shared sidebar into the hand-written front page.
 *
 * site/index.html is the one page no generator owns, so it used to carry its
 * own copy of the navigation, and the copy drifted: it had two links that no
 * other page had. The markup now comes from scripts/shell.ts and lands between
 * marker comments. Everything outside the markers is left alone.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { footerLinks, shellHead, sidebar } from './shell.js';

const PAGE = 'site/index.html';

/** Replace each marked region. Running it twice changes nothing. */
export function injectShell(html: string): string {
  const regions: Record<string, string> = {
    head: shellHead('./'),
    nav: sidebar({ up: './', section: 'find', path: 'index.html' }),
    links: footerLinks('./'),
  };
  let out = html;
  for (const [name, markup] of Object.entries(regions)) {
    const start = `<!-- ${name}:start -->`;
    const end = `<!-- ${name}:end -->`;
    const a = out.indexOf(start);
    const b = out.indexOf(end);
    // Losing a marker would otherwise leave the old markup in place for good,
    // with a build that still reports success.
    if (a < 0 || b < a) throw new Error(`${PAGE} has lost its ${start} … ${end} markers`);
    out = `${out.slice(0, a + start.length)}\n${markup}\n${out.slice(b)}`;
  }
  return out;
}

async function main() {
  const html = await readFile(PAGE, 'utf8');
  const next = injectShell(html);
  if (next !== html) await writeFile(PAGE, next);
  console.log(`${PAGE} sidebar ${next === html ? 'already up to date' : 'updated'}`);
}

// check-links imports injectShell, and must not rewrite the page it checks.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
