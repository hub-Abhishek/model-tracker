/**
 * Build the learning section.
 *
 * Two kinds of page, deliberately:
 *  - hand-written articles in content/learn/*.md, for prose and judgement;
 *  - a benchmark glossary GENERATED from data/benchmarks.json, so the guidance
 *    can never drift from the data the fit engine and profiles use.
 *
 * That split is the project's governing principle applied to content: compute
 * what can be computed, write only what needs a person.
 *
 * Plain static HTML, no framework. Separate pages rather than tabs because
 * being findable by search is how anyone arrives at a project like this.
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { marked } from 'marked';
import { BENCHMARKS, PROFILES } from '../src/core/data.js';
import { DIMENSION_LABELS } from '../src/core/types.js';

interface Article {
  slug: string;
  title: string;
  summary: string;
  order: number;
  readingMinutes: number;
  body: string;
}

/** Minimal frontmatter reader: `key: value` lines between --- fences. */
function frontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(m[0].length) };
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function shell(opts: {
  title: string;
  search: string;
  depth: number;
  body: string;
  lede?: string;
  eyebrow?: string;
}): string {
  const up = '../'.repeat(opts.depth);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<meta name="claude:search" content="${esc(opts.search)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${up}learn.css">
</head>
<body>
<div class="wrap">
<nav class="topnav">
  <a class="home" href="${up}index.html">Local LLM Fit Engine</a>
  <a href="${up}learn/index.html">Learn</a>
  <a href="${up}map.html">Site map</a>
</nav>
<article>
${opts.eyebrow ? `<p class="eyebrow">${esc(opts.eyebrow)}</p>` : ''}
<h1>${esc(opts.title)}</h1>
${opts.lede ? `<p class="lede">${opts.lede}</p>` : ''}
${opts.body}
</article>
<footer>
  <p>Part of <a href="${up}index.html">model-tracker</a>, an open database of
  locally runnable language models. Code Apache-2.0, data CC BY 4.0.</p>
</footer>
</div>
</body>
</html>
`;
}

/** The benchmark glossary, generated from the registry. */
function glossary(): string {
  const order = { high: 0, medium: 1, low: 2 } as const;
  const sorted = [...BENCHMARKS].sort(
    (a, b) => order[a.localRelevance] - order[b.localRelevance] || a.name.localeCompare(b.name),
  );

  const groups = (['high', 'medium', 'low'] as const).map((rel) => {
    const items = sorted.filter((b) => b.localRelevance === rel);
    if (!items.length) return '';
    const heading = {
      high: 'Worth your attention for local models',
      medium: 'Useful with caveats',
      low: 'Famous, but close to useless for picking a local model',
    }[rel];
    const why = {
      high: 'These discriminate in the 1B-70B range and predict whether a model will actually work in a pipeline.',
      medium: 'Real signal, but each needs a caveat read before you trust the number.',
      low: 'Either saturated — every capable model is near the ceiling — or so hard that nothing you can run at home scores above chance. In both cases there is no signal left.',
    }[rel];

    const rows = items
      .map((b) => {
        const chips = [
          `<span class="chip chip-${b.contaminationRisk}">contamination ${b.contaminationRisk}</span>`,
          b.saturated ? '<span class="chip chip-high">saturated</span>' : '',
          b.varianceRisk === 'high' ? '<span class="chip chip-high">high variance</span>' : '',
          `<span class="chip">${esc(DIMENSION_LABELS[b.dimension])}</span>`,
          b.itemCount ? `<span class="chip">${b.itemCount} items</span>` : '',
        ].filter(Boolean).join('');
        return `<section class="bench" id="${b.id}">
  <h3><a href="${esc(b.url)}">${esc(b.name)}</a></h3>
  <div class="chips">${chips}</div>
  <dl>
    <dt>Measures</dt><dd>${esc(b.measures)}</dd>
    <dt>Does not measure</dt><dd>${esc(b.doesNotMeasure)}</dd>
    <dt>Watch out</dt><dd>${esc(b.gotcha)}</dd>
  </dl>
</section>`;
      })
      .join('\n');

    return `<h2>${heading}</h2>\n<p class="group-why">${why}</p>\n${rows}`;
  });

  return groups.join('\n');
}

/** The task-profile reference, generated from the profile registry. */
function profilesPage(): string {
  return PROFILES.map((p) => {
    const req = Object.entries(p.requires)
      .map(([k, v]) => {
        const label: Record<string, string> = {
          toolCalling: 'tool calling', vision: 'image input', reasoning: 'reasoning mode',
          minContext: 'context', commercialUse: 'unconditional commercial use',
          minDecodeTps: 'generation speed',
        };
        if (k === 'minContext') return `at least ${Math.round(Number(v) / 1024)}k context`;
        if (k === 'minDecodeTps') return `at least ${v} tokens/s`;
        return label[k] ?? k;
      })
      .map((x) => `<li>${esc(x)}</li>`)
      .join('');
    const benches = p.keyBenchmarks.length
      ? p.keyBenchmarks
          .map((b) => `<a href="benchmarks.html#${b}">${esc(BENCHMARKS.find((x) => x.id === b)?.name ?? b)}</a>`)
          .join(', ')
      : '<em>nothing public measures this well</em>';
    return `<section class="bench" id="${p.id}">
  <h3>${esc(p.name)}</h3>
  <p>${esc(p.summary)}</p>
  <dl>
    <dt>Hard requirements</dt><dd><ul class="req">${req}</ul></dd>
    <dt>Quality that matters</dt><dd>${p.priorities.map((d) => esc(DIMENSION_LABELS[d])).join(', ')}</dd>
    <dt>Benchmarks that predict it</dt><dd>${benches}</dd>
    <dt>What usually goes wrong</dt><dd>${esc(p.pitfall)}</dd>
  </dl>
</section>`;
  }).join('\n');
}

async function main() {
  await mkdir('site/learn', { recursive: true });

  const files = (await readdir('content/learn')).filter((f) => f.endsWith('.md'));
  const articles: Article[] = [];

  for (const f of files) {
    const raw = await readFile(`content/learn/${f}`, 'utf8');
    const { meta, body } = frontmatter(raw);
    const words = body.split(/\s+/).length;
    articles.push({
      slug: f.replace(/\.md$/, ''),
      title: meta['title'] ?? f,
      summary: meta['summary'] ?? '',
      order: Number(meta['order'] ?? 99),
      readingMinutes: Math.max(1, Math.round(words / 220)),
      body: await marked.parse(body),
    });
  }
  articles.sort((a, b) => a.order - b.order);

  for (const a of articles) {
    await writeFile(
      `site/learn/${a.slug}.html`,
      shell({
        title: a.title,
        search: `${a.summary} An explainer from model-tracker, an open database of language models that run on local hardware. Covers how to read benchmark scores for small open-weight models.`,
        depth: 1,
        eyebrow: `Learn · ${a.readingMinutes} min read`,
        body: a.body,
      }),
    );
  }

  await writeFile(
    'site/learn/benchmarks.html',
    shell({
      title: 'Which benchmark means what',
      search: 'A reference to LLM benchmarks grouped by how much they tell you about models you can run on your own machine. For each test: what it measures, what it does not measure, contamination risk, and the specific trap in reading its score. Covers MMLU, MMLU-Pro, GPQA, AIME, HumanEval+, SWE-bench, Aider Polyglot, BFCL, IFEval, RULER, Arena Elo and others.',
      depth: 1,
      eyebrow: 'Reference · generated from the dataset',
      lede: 'Grouped by whether the score tells you anything useful about a model small enough to run at home. Every entry says what the test does <em>not</em> measure, because that is usually the more informative half.',
      body: glossary(),
    }),
  );

  await writeFile(
    'site/learn/tasks.html',
    shell({
      title: 'Matching a model to a job',
      search: 'A reference of common tasks for locally run language models — coding agents, inline completion, document question answering, structured extraction, long summarisation, creative writing, vision, multilingual work — with the hard requirements each one implies, which benchmarks predict success, and the practical failure mode for each.',
      depth: 1,
      eyebrow: 'Reference · generated from the dataset',
      lede: 'What each kind of work actually demands, split into requirements that can be checked and qualities that can only be estimated.',
      body: profilesPage(),
    }),
  );

  const cards = [
    ...articles.map(
      (a) => `<li><a href="${a.slug}.html"><span class="ct">${esc(a.title)}</span>
      <span class="cs">${esc(a.summary)}</span>
      <span class="cm">${a.readingMinutes} min read</span></a></li>`,
    ),
    `<li><a href="benchmarks.html"><span class="ct">Which benchmark means what</span>
      <span class="cs">All ${BENCHMARKS.length} benchmarks we track, grouped by whether they tell you anything about a model you can actually run.</span>
      <span class="cm">Reference</span></a></li>`,
    `<li><a href="tasks.html"><span class="ct">Matching a model to a job</span>
      <span class="cs">${PROFILES.length} common tasks, the hard requirements each implies, and what usually goes wrong.</span>
      <span class="cm">Reference</span></a></li>`,
  ].join('\n');

  await writeFile(
    'site/learn/index.html',
    shell({
      title: 'Learn',
      search: 'A short reading list about running language models on your own hardware: how to read a benchmark score, which benchmarks matter for small models, what quantisation levels mean, why context length costs memory, and how to match a model to a task. Plus a curated list of free external resources.',
      depth: 1,
      eyebrow: 'model-tracker',
      lede: 'Short pieces on reading benchmark scores sceptically, choosing a quantisation, and understanding what context length costs you. No sign-up, no newsletter.',
      body: `<ul class="cards">${cards}</ul>`,
    }),
  );

  console.log(`built ${articles.length} articles + 2 generated references + index`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
