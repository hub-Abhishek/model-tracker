/** Sanity demo: what the fit engine actually says. Not part of the site. */
import { bestQuantFor, computeFit, formatContext, usabilityBand } from '../src/core/fit.js';
import { quantsFor } from '../src/core/builds.js';
import { getQuant } from '../src/core/quants.js';
import { DEVICES, MODELS, getDevice, getEngine } from '../src/core/data.js';
import { formatBytes } from '../src/core/memory.js';

// The generated dataset, not data/models.seed.json. The seed is a test
// fixture that is allowed to drift, so demoing it showed stale numbers and —
// worse — could never show a model added since the fixture was written, which
// is exactly what /add-model sends you here to check.
const models = MODELS;

function report(deviceId: string, engineId: string, context: number) {
  const device = getDevice(deviceId);
  const engine = getEngine(engineId);
  console.log(`\n${'='.repeat(78)}`);
  console.log(`${device.name}  |  ${engine.name}  |  ${formatContext(context)} context`);
  console.log(`memory budget ${formatBytes(device.memory * device.memoryUsableFraction)} of ${formatBytes(device.memory)}  |  ${device.bandwidthGBs} GB/s`);
  console.log('='.repeat(78));

  const rows = models
    .map((m) => {
      const rec = bestQuantFor(m.arch, quantsFor(m), device, engine, context);
      const fit = rec ? rec.fit : computeFit({ arch: m.arch, quant: getQuant('q4_k_m'), device, engine, context });
      return { m, quant: rec?.quant, fit };
    })
    .sort((a, b) => b.fit.speed.decodeTps - a.fit.speed.decodeTps);

  console.log(
    'model'.padEnd(26) + 'quant'.padEnd(9) + 'needs'.padEnd(9) + 'verdict'.padEnd(13) + 'tok/s'.padStart(7) + '  feel'
  );
  console.log('-'.repeat(78));
  for (const { m, quant, fit } of rows) {
    const verdict = fit.verdict === 'wont-run' ? 'wont run' : fit.verdict;
    const tps = fit.verdict === 'wont-run' ? '—' : fit.speed.decodeTps.toFixed(0);
    const feel = fit.verdict === 'wont-run' ? '' : usabilityBand(fit.speed.decodeTps);
    console.log(
      m.name.slice(0, 25).padEnd(26) +
      (quant?.label ?? 'Q4_K_M').padEnd(9) +
      formatBytes(fit.memory.total).padEnd(9) +
      verdict.padEnd(13) +
      tps.padStart(7) + '  ' + feel
    );
  }
}

report('apple-m4-16gb', 'llama-cpp-metal', 8192);
report('rtx-3060-12gb', 'llama-cpp-cuda', 8192);
report('rtx-4090-24gb', 'llama-cpp-cuda', 32768);

// Show the long-context cliff on one model.
console.log(`\n${'='.repeat(78)}`);
console.log('Llama 3.1 8B Q4_K_M on an Apple M4 16GB as context grows');
console.log('='.repeat(78));
const a = models.find((m) => m.id === 'llama-3.1-8b')!.arch;
const dev = getDevice('apple-m4-16gb');
const eng = getEngine('llama-cpp-metal');
console.log('context'.padEnd(10) + 'total'.padEnd(10) + 'kv cache'.padEnd(11) + 'verdict'.padEnd(13) + 'tok/s');
console.log('-'.repeat(78));
for (const ctx of [2048, 8192, 16384, 32768, 65536, 131072]) {
  const f = computeFit({ arch: a, quant: getQuant('q4_k_m'), device: dev, engine: eng, context: ctx });
  console.log(
    formatContext(ctx).padEnd(10) +
    formatBytes(f.memory.total).padEnd(10) +
    formatBytes(f.memory.kvCache).padEnd(11) +
    (f.verdict === 'wont-run' ? 'wont run' : f.verdict).padEnd(13) +
    (f.verdict === 'wont-run' ? '—' : f.speed.decodeTps.toFixed(0))
  );
}
console.log(`\n${DEVICES.length} devices x ${models.length} models in the database.\n`);
