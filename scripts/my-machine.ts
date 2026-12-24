/** What we predict for a given device, for comparison against a real run. */
import { MODELS, getDevice, getEngine } from '../src/core/data.js';
import { quantsFor } from '../src/core/builds.js';
import { getQuant } from '../src/core/quants.js';
import { bestQuantFor, computeFit, usabilityBand } from '../src/core/fit.js';
import { formatBytes } from '../src/core/memory.js';

const device = getDevice(process.argv[2] ?? 'apple-m4-pro-24gb');
const engine = getEngine('llama-cpp-metal');
const ctx = Number(process.argv[3] ?? 4096);

console.log(`${device.name} · ${device.bandwidthGBs} GB/s · budget ${formatBytes(device.memory * device.memoryUsableFraction)} · ${engine.name} · ${ctx} ctx`);
console.log(`engine decodeEfficiency ${engine.decodeEfficiency}, prefillEfficiency ${engine.prefillEfficiency}\n`);
console.log('model                     quant     needs    predicted tok/s  feel');
const rows = MODELS.map((m) => {
  const rec = bestQuantFor(m.arch, quantsFor(m), device, engine, ctx);
  const quant = rec?.quant ?? getQuant('q4_k_m');
  const fit = rec?.fit ?? computeFit({ arch: m.arch, quant, device, engine, context: ctx });
  return { m, quant, fit };
}).filter((r) => r.fit.verdict !== 'wont-run')
  .sort((a, b) => b.fit.speed.decodeTps - a.fit.speed.decodeTps);

for (const { m, quant, fit } of rows) {
  console.log(
    m.name.slice(0, 25).padEnd(26) + quant.label.padEnd(10) +
    formatBytes(fit.memory.total).padEnd(9) +
    fit.speed.decodeTps.toFixed(0).padStart(12) + '     ' + usabilityBand(fit.speed.decodeTps),
  );
}
console.log(`\n${rows.length} of ${MODELS.length} models run here.`);
