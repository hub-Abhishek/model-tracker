/**
 * Documentation reference check.
 *
 * Every file path, npm script and slash command named in the documentation
 * must resolve. This exists because a stale path was found in the single worst
 * place it could be: CLAUDE.md's second non-negotiable told an agent to edit
 * `site/app.ts`, which had been moved to `src/web/app.ts` several commits
 * earlier. Nothing noticed — the file still built, every test still passed.
 *
 * Paths are written in shorthand throughout the docs (`core/memory.ts` for
 * `src/core/memory.ts`, `deploy.yml` for the workflow), which is good prose, so
 * the check resolves a reference against a list of prefixes rather than
 * demanding it be written in full.
 */
import { readFile, readdir, access } from 'node:fs/promises';
import { join } from 'node:path';

/** Where a shorthand path may legitimately live. */
const PREFIXES = [
  '', 'src/', 'src/core/', 'src/ingest/', 'src/web/', 'src/eval/', 'src/__tests__/',
  'src/core/__tests__/', 'src/ingest/__tests__/', 'scripts/', 'data/', 'site/',
  'docs/', 'content/learn/', '.github/workflows/', '.claude/commands/',
];

/**
 * Names that look like local files but are not, and must not be flagged.
 * Each needs a reason, or this list becomes a way to silence real breakage.
 */
const NOT_OURS = new Map<string, string>([
  ['config.json', "HuggingFace's per-model config, not a file in this repo"],
  ['BACKLOG.md', 'cited as the file we decided NOT to create'],
  ['settings.local.json', 'an example of a file never to commit'],
  ['credentials.json', 'an example of a file never to commit'],
]);

async function exists(p: string): Promise<boolean> {
  try { await access(p); return true; } catch { return false; }
}

async function main(): Promise<number> {
  const docs = [
    'README.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'LICENSE-DATA.md',
    ...(await readdir('docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
    ...(await readdir('.claude/commands')).map((f) => `.claude/commands/${f}`),
  ];

  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { scripts: Record<string, string> };
  const scripts = new Set(Object.keys(pkg.scripts));
  const commands = new Set((await readdir('.claude/commands')).map((f) => f.replace(/\.md$/, '')));

  const problems: { doc: string; kind: string; ref: string }[] = [];

  for (const doc of docs) {
    const text = await readFile(doc, 'utf8');

    // Local markdown links.
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = (m[1] ?? '').split('#')[0]!.trim();
      if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
      const here = doc.includes('/') ? doc.slice(0, doc.lastIndexOf('/')) : '';
      if (!(await exists(join(here, target))) && !(await exists(target))) {
        problems.push({ doc, kind: 'dead link', ref: target });
      }
    }

    // npm scripts. A line marked "proposed" names an interface, not a script.
    for (const m of text.matchAll(/npm run ([a-z:]+)/g)) {
      const name = m[1]!;
      const line = text.slice(0, m.index).split('\n').pop() ?? '';
      if (/proposed/i.test(line)) continue;
      if (!scripts.has(name)) problems.push({ doc, kind: 'missing npm script', ref: name });
    }

    // Slash commands.
    for (const m of text.matchAll(/`\/([a-z-]+)`/g)) {
      if (!commands.has(m[1]!)) problems.push({ doc, kind: 'missing slash command', ref: `/${m[1]}` });
    }

    // Backticked file paths.
    for (const m of text.matchAll(/`([A-Za-z0-9_./-]+\.(?:ts|json|md|html|css|yml|js|txt))`/g)) {
      const ref = m[1]!;
      if (NOT_OURS.has(ref) || ref.includes('*') || /^(https?|node):/.test(ref)) continue;
      let found = false;
      for (const prefix of PREFIXES) {
        if (await exists(prefix + ref)) { found = true; break; }
      }
      if (!found) problems.push({ doc, kind: 'path not found', ref });
    }
  }

  console.log(`Checked references in ${docs.length} documents`);
  if (!problems.length) {
    console.log('Every path, script and command named in the docs resolves.');
    return 0;
  }
  for (const p of problems) console.log(`  BROKEN  ${p.doc}  [${p.kind}]  ${p.ref}`);
  console.log(`\n${problems.length} broken reference(s).`);
  return 1;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(2); });
