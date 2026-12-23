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
import { esc, shell } from './shell.js';
import { BENCHMARKS, PROFILES } from '../src/core/data.js';
import { DIMENSION_LABELS } from '../src/core/types.js';

interface Article {
  slug: string;
  title: string;
  summary: string;
  order: number;
  /** Which stage of the journey this belongs to; absent for the spine. */
  stage?: string;
  /** True for the one article that *is* the path rather than a step on it. */
  spine: boolean;
  readingMinutes: number;
  body: string;
}

/**
 * The journey, as stages. A newcomer's problem is not missing information, it
 * is ordering: the vocabulary usually arrives before the reason for it. The
 * stage an article belongs to is declared in its own frontmatter, and the path
 * below is generated from that, so the reading order shown on the index and on
 * the Start here page cannot drift from the articles that exist.
 */
const STAGES: { id: string; title: string; blurb: string }[] = [
  {
    id: 'orient',
    title: 'Get oriented',
    blurb: 'What a local model is, what it is not, and getting one running. Enough on its own to be useful.',
  },
  {
    id: 'fit',
    title: 'Work out what fits',
    blurb: 'The arithmetic that decides whether a model runs on your machine. The two most commonly skipped pieces, and the two that save the most wasted time.',
  },
  {
    id: 'judge',
    title: 'Judge quality honestly',
    blurb: 'How to read a published score, and which scores say anything at all about a model this size.',
  },
  {
    id: 'choose',
    title: 'Choose for your job',
    blurb: 'Going from "it runs" to "it is the right one for this", and where to look next.',
  },
];

/**
 * Steps in the path that are not articles: generated references and the engine
 * itself. `order` is shared with the articles' frontmatter numbering, which is
 * spaced in tens so these can sit between them.
 */
interface Step { href: string; title: string; summary: string; meta: string; order: number }

const EXTRA_STEPS: Record<string, Step[]> = {
  fit: [{
    href: '../index.html',
    title: 'The fit engine',
    summary: 'Your machine, your context length, every model we track: what fits, at which quantisation, and how fast.',
    meta: 'Tool',
    order: 50,
  }],
  judge: [{
    href: 'benchmarks.html',
    title: 'Which benchmark means what',
    summary: 'Every benchmark we track, grouped by whether it tells you anything about a model you can actually run.',
    meta: 'Reference',
    order: 80,
  }],
  choose: [{
    href: 'tasks.html',
    title: 'Matching a model to a job',
    summary: 'Common tasks, the hard requirements each implies, and what usually goes wrong.',
    meta: 'Reference',
    order: 90,
  }],
};

/** One card. Used by both the index and the generated path. */
function card(href: string, title: string, summary: string, meta: string): string {
  return `<li><a href="${esc(href)}"><span class="ct">${esc(title)}</span>
      <span class="cs">${esc(summary)}</span>
      <span class="cm">${esc(meta)}</span></a></li>`;
}

/** The staged path, generated from frontmatter so it cannot go stale. */
function journey(articles: Article[], opts: { headingLevel: 2 | 3 }): string {
  const h = `h${opts.headingLevel}`;
  return STAGES.map((stage, i) => {
    const steps = [
      ...articles
        .filter((a) => a.stage === stage.id)
        .map((a) => ({
          href: `${a.slug}.html`, title: a.title, summary: a.summary,
          meta: `${a.readingMinutes} min read`, order: a.order,
        })),
      ...(EXTRA_STEPS[stage.id] ?? []),
    ]
      .sort((a, b) => a.order - b.order)
      .map((x) => card(x.href, x.title, x.summary, x.meta));
    if (!steps.length) return '';
    return `<section class="stage">
  <${h} class="stage-h"><span class="stage-n">Stage ${i + 1}</span> ${esc(stage.title)}</${h}>
  <p class="group-why">${esc(stage.blurb)}</p>
  <ul class="cards">${steps.join('\n')}</ul>
</section>`;
  }).filter(Boolean).join('\n');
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
      ...(meta['stage'] ? { stage: meta['stage'] } : {}),
      spine: meta['spine'] === 'true',
      readingMinutes: Math.max(1, Math.round(words / 220)),
      body: await marked.parse(body),
    });
  }
  articles.sort((a, b) => a.order - b.order);

  // An article with no stage would still be built but would appear in no list,
  // so nothing would link to it and nobody would find it. check:links cannot
  // catch that — an orphan has no broken link, it has no link at all — so the
  // build refuses instead.
  const orphans = articles.filter((a) => !a.spine && !STAGES.some((s) => s.id === a.stage));
  if (orphans.length) {
    const ids = STAGES.map((s) => s.id).join(', ');
    throw new Error(
      `these articles declare no known stage, so nothing would link to them: ` +
        `${orphans.map((a) => `${a.slug} (stage: ${a.stage ?? 'absent'})`).join(', ')}. ` +
        `Add "stage: <${ids}>" to the frontmatter, or "spine: true" for the path itself.`,
    );
  }

  for (const a of articles) {
    // The spine describes the path; the path itself is generated beneath it
    // from the other articles' frontmatter. Writing the reading order by hand
    // in prose would be a second copy of it, free to rot.
    const body = a.spine
      ? `${a.body}\n<h2>The path</h2>\n${journey(articles, { headingLevel: 3 })}`
      : a.body;
    await writeFile(
      `site/learn/${a.slug}.html`,
      shell({
        title: a.title,
        path: `learn/${a.slug}.html`,
        description: a.summary,
        search: `${a.summary} An explainer from model-tracker, an open database of language models that run on local hardware. Covers how to read benchmark scores for small open-weight models.`,
        depth: 1,
        eyebrow: a.spine ? 'Learn · the path' : `Learn · ${a.readingMinutes} min read`,
        body,
      }),
    );
  }

  await writeFile(
    'site/learn/benchmarks.html',
    shell({
      title: 'Which benchmark means what',
      path: 'learn/benchmarks.html',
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
      path: 'learn/tasks.html',
      search: 'A reference of common tasks for locally run language models — coding agents, inline completion, document question answering, structured extraction, long summarisation, creative writing, vision, multilingual work — with the hard requirements each one implies, which benchmarks predict success, and the practical failure mode for each.',
      depth: 1,
      eyebrow: 'Reference · generated from the dataset',
      lede: 'What each kind of work actually demands, split into requirements that can be checked and qualities that can only be estimated.',
      body: profilesPage(),
    }),
  );

  const spine = articles.find((a) => a.spine);

  await writeFile(
    'site/learn/index.html',
    shell({
      title: 'Learn',
      path: 'learn/index.html',
      search: 'A guided path for people new to running language models on their own hardware, in four stages: what a local model is and how to run one, the arithmetic that decides what fits, how to read a benchmark score sceptically, and how to match a model to a task. Plus a curated list of free external resources.',
      depth: 1,
      eyebrow: 'model-tracker',
      lede: 'A path rather than a pile: four stages, ordered so that nothing uses a term it has not already explained. Start at the top if this is new to you, or jump to the stage you need. No sign-up, no newsletter.',
      body: `${spine ? `<ul class="cards cards-lead">${card(`${spine.slug}.html`, spine.title, spine.summary, 'Read this first')}</ul>` : ''}
${journey(articles, { headingLevel: 2 })}
<section class="stage">
  <h2 class="stage-h">Elsewhere on this site</h2>
  <ul class="cards">${card('../models/index.html', 'Every model we track', 'One page per model: architecture, what it fits on, licence, and whatever quality data exists.', 'Database')}</ul>
</section>`,
    }),
  );

  console.log(`built ${articles.length} articles + 2 generated references + index`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
