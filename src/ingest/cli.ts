/**
 * Ingest CLI.
 *
 *   npm run refresh:models    architectures from HuggingFace -> data/models.json
 *   npm run refresh:ratings   third-party scores            -> data/ratings.json
 *   npm run verify            check the committed data without fetching
 *
 * Exit codes matter, because CI and the agent both read them:
 *   0  clean
 *   1  something needs a human or an agent (reported on stdout)
 *   2  the run itself failed
 */
import { refreshModels } from './models.js';
import { refreshRatings } from './ratings.js';
import { verify } from './verify.js';

const C = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
};

async function doModels(): Promise<number> {
  const token = process.env['HF_TOKEN'];
  console.log(C.bold('Refreshing model architectures from HuggingFace'));
  if (!token) console.log(C.dim('  no HF_TOKEN set; gated repos will fall back to the API config'));

  const r = await refreshModels(token ? { token } : {});

  console.log(`\n  ${C.green(String(r.updated.length))} models written to data/models.json`);

  if (r.changes.length) {
    console.log(`\n${C.bold('Changes from the previous data:')}`);
    for (const c of r.changes) console.log(`  ${c.id}  ${c.field}: ${c.was} -> ${C.bold(String(c.now))}`);
  } else {
    console.log(C.dim('\n  no architecture changes'));
  }

  if (r.gated.length) console.log(`\n${C.dim(`gated repos (API metadata only): ${r.gated.join(', ')}`)}`);

  if (r.warnings.length) {
    console.log(`\n${C.yellow('Warnings:')}`);
    for (const w of r.warnings) console.log(`  ${w.id}: ${w.warning}`);
  }

  if (r.failed.length) {
    console.log(`\n${C.red('Needs attention — kept the previous record:')}`);
    for (const f of r.failed) console.log(`  ${f.id}: ${f.reason}`);
    return 1;
  }
  return r.warnings.length ? 1 : 0;
}

async function doRatings(): Promise<number> {
  console.log(C.bold('Refreshing third-party ratings'));
  const r = await refreshRatings();
  console.log(`\n  ${C.green(String(r.written))} ratings from ${r.sources.length} sources`);
  for (const s of r.sources) console.log(`    ${s.id}: ${s.count} ratings, ${s.matched} models matched`);
  if (r.context.length) {
    console.log(`\n${C.bold('Effective context (RULER):')}`);
    for (const c of r.context) {
      const k = (n: number) => (n >= 1024 ? `${Math.round(n / 1024)}k` : String(n));
      const flag = c.selfReported ? C.yellow(' self-reported') : '';
      const loss = c.effective < c.claimed ? C.red(` (${k(c.claimed)} claimed)`) : '';
      console.log(`  ${c.modelId.padEnd(26)} effective ${k(c.effective)}${loss}${flag}`);
    }
  }

  if (r.unmatched.length) {
    console.log(`\n${C.yellow('Source names we could not match to a tracked model:')}`);
    console.log(C.dim('  (add an alias in data/registry.json if one of these is a model we track)'));
    for (const u of r.unmatched.slice(0, 25)) console.log(`  ${u.sourceId}: ${u.name}`);
    if (r.unmatched.length > 25) console.log(C.dim(`  ...and ${r.unmatched.length - 25} more`));
  }
  if (r.failed.length) {
    console.log(`\n${C.red('Sources that failed:')}`);
    for (const f of r.failed) console.log(`  ${f.id}: ${f.reason}`);
    return 1;
  }
  return 0;
}

async function main(): Promise<number> {
  const cmd = process.argv[2] ?? 'help';
  switch (cmd) {
    case 'models': return doModels();
    case 'ratings': return doRatings();
    case 'verify': return verify();
    case 'all': {
      const a = await doModels();
      const b = await doRatings();
      const c = await verify();
      return Math.max(a, b, c);
    }
    default:
      console.log('usage: tsx src/ingest/cli.ts <models|ratings|verify|all>');
      return 2;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(2);
  });
