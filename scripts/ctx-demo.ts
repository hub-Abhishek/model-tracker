/** Sanity demo for the effective-context integration. Not part of the site. */
import { MODELS, RATINGS, RATING_SOURCES, EFFECTIVE_CONTEXT, getDevice, getEngine, getProfile } from '../src/core/data.js';
import { matchProfile } from '../src/core/profiles.js';
import { getQuant } from '../src/core/quants.js';

const map = new Map(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c]));
const ms = matchProfile({
  profile: getProfile('long-summarisation')!, models: MODELS,
  device: getDevice('apple-m4-max-128gb'), engine: getEngine('llama-cpp-metal'),
  quant: getQuant('q4_k_m'), context: 131072, ratings: RATINGS, sources: RATING_SOURCES,
  effectiveContext: map,
});
console.log('Long document summarisation, Apple M4 Max 128GB, 64k required:\n');
for (const m of ms.slice(0, 9)) {
  const tag = m.verdict === 'measured' ? 'MEAS' : m.verdict === 'viable' ? 'ok  ' : '--  ';
  const why = m.verdict === 'unsuitable'
    ? m.fails[0]
    : (m.meets.find((x) => /context/i.test(x)) ?? m.meets[0]);
  console.log(`  ${tag} ${m.modelId.padEnd(24)} ${why}`);
}
