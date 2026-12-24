/**
 * "How it's built": the diagram, one explanation per part, and where the
 * parameters are. The page owns the frame and the words; the pictures come
 * from scripts/visuals/ and can be replaced one at a time.
 */
import { parameterShares, type Part } from '../src/core/shares.js';
import type { ModelArch } from '../src/core/types.js';
import { esc } from './shell.js';
import { drawPart } from './visuals/index.js';

const n = (x: number) => x.toLocaleString('en-GB');

const TITLES: Record<Part, string> = {
  embedding: 'Embedding', attention: 'Attention', feedforward: 'Feed-forward', output: 'Output',
};

function attentionText(a: ModelArch): string {
  const base = 'This is how the model uses context. Each new token looks back at earlier ones to decide what matters. What it stores for this is the KV cache, which is why long chats need more memory.';
  if (a.attention?.swaLayers) {
    return `${base} In this model, ${a.attention.swaLayers} of ${a.layers} layers look back only ${n(a.attention.window)} tokens, so their part of the cache stops growing.`;
  }
  const each = a.attnHeads / a.kvHeads;
  return each > 1
    ? `${base} Here ${each} query heads share each stored set, so the cache is ${each} times smaller than it would be without sharing.`
    : base;
}

function feedforwardText(a: ModelArch): string {
  if (a.moe) {
    return `Each layer holds ${a.moe.experts} small networks called experts, and uses ${a.moe.active} of them for each token. You download and store all of them, but only a few are read each time, so the model runs faster than its size suggests.`;
  }
  const base = 'Each token is widened, processed, then narrowed again, with no reference to its neighbours.';
  return a.ffnSize
    ? `Each token is widened from ${n(a.hiddenSize)} numbers to ${n(a.ffnSize)}, processed, then narrowed again, with no reference to its neighbours.`
    : base;
}

export function architecture(a: ModelArch): string {
  const shares = parameterShares(a);
  const parts: Record<Part, { sub: string; text: string; art: string; link: [string, string] }> = {
    embedding: {
      sub: `Turns each token into ${n(a.hiddenSize)} numbers`,
      text: `A lookup table with one row for each of the ${n(a.vocabSize)} tokens the model knows. Each row holds ${n(a.hiddenSize)} numbers, which is how the model represents that token from here on.`,
      art: '',
      link: ['what-is-a-local-model.html', 'What running a model locally means'],
    },
    attention: {
      sub: 'Looks back at earlier tokens',
      text: attentionText(a),
      art: drawPart('attention', a),
      link: ['context-costs-memory.html', 'Why context length costs memory'],
    },
    feedforward: {
      sub: a.moe ? `Uses ${a.moe.active} of ${a.moe.experts} experts` : 'Works on each token by itself',
      text: feedforwardText(a),
      art: drawPart('feedforward', a),
      link: ['quantisation.html', 'How quantisation shrinks a model'],
    },
    output: {
      sub: `Scores all ${n(a.vocabSize)} possible next tokens`,
      text: `Compares the final ${n(a.hiddenSize)} numbers with every token in the vocabulary and gives each a score. One of the highest is picked and added to the text, and the whole process starts again.`,
      art: '',
      link: ['what-is-a-local-model.html', 'What running a model locally means'],
    },
  };

  const button = (p: Part) =>
    `<button type="button" class="part" data-part-button="${p}" aria-pressed="false"><strong>${TITLES[p]}</strong><span>${esc(parts[p].sub)}</span></button>`;
  const arrow = '<i class="arrow" aria-hidden="true"></i>';

  const panels = (Object.keys(parts) as Part[])
    .map((p) => `<section class="part-panel" data-part="${p}">
<h3>${TITLES[p]}</h3>
<p>${esc(parts[p].text)}</p>
${parts[p].art}
<p><a href="../learn/${parts[p].link[0]}">${esc(parts[p].link[1])}</a></p>
</section>`)
    .join('\n');

  // No shares at all beats shares of a total they do not add up to.
  const bars = shares
    ? `<h3 class="shares-h">Where the ${(a.params / 1e9).toFixed(a.params < 1e10 ? 2 : 1)} billion parameters are</h3>
<dl class="shares">${(Object.entries(shares) as [Part, number][])
        .sort((x, y) => y[1] - x[1])
        .map(([p, v]) => v
          ? `<div data-share="${p}"><dt>${TITLES[p]}</dt><dd><i style="width:${(v * 100).toFixed(1)}%"></i></dd><dd>${(v * 100).toFixed(1)}%</dd></div>`
          : `<div data-share="${p}"><dt>${TITLES[p]}</dt><dd class="shares-note">reuses the embedding</dd><dd></dd></div>`)
        .join('')}</dl>`
    : '<p class="note">We do not show how the parameters divide up, because the parts we know do not add up to the published total. Models that read images have extra parts.</p>';

  return `<div class="arch">
<div class="stack">
<p>Your text, split into tokens</p>${arrow}
${button('embedding')}${arrow}
<div class="layer"><p><span>One layer</span><strong>× ${a.layers}</strong></p>
${button('attention')}${arrow}
${button('feedforward')}</div>${arrow}
${button('output')}${arrow}
<p>The next token</p>
</div>
<div><div class="part-panels" aria-live="polite">${panels}</div>
${bars}</div>
</div>`;
}
