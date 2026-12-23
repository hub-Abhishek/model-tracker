/**
 * Build the Guide.
 *
 * Two kinds of page, deliberately:
 *  - hand-written articles in content/learn/*.md, for prose and judgement;
 *  - a benchmark glossary GENERATED from data/benchmarks.json, so the guidance
 *    can never drift from the data the fit engine and profiles use.
 *
 * That split is the project's governing principle applied to content: compute
 * what can be computed, write only what needs a person.
 *
 * Which pages exist, their sections and their order come from guide.ts, which
 * the sidebar reads too, so the two cannot disagree.
 *
 * Plain static HTML, no framework. Separate pages rather than tabs because
 * being findable by search is how anyone arrives at a project like this.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { marked } from 'marked';
import { frontmatter, loadGuide, type GuidePage, type GuideSection } from './guide.js';
import { esc, shell, type ShellOptions } from './shell.js';
import { BASE_URL } from './site-config.js';
import { BENCHMARKS, PROFILES } from '../src/core/data.js';
import { DIMENSION_LABELS } from '../src/core/types.js';

/** A page together with its section and its neighbours in reading order. */
interface Placed {
  page: GuidePage;
  section: GuideSection;
  prev: GuidePage | undefined;
  next: GuidePage | undefined;
}

/**
 * The Guide flattened into one reading order. Previous and next cross section
 * boundaries on purpose: a reader working through it should not hit a dead end
 * at the foot of each section.
 */
function readingOrder(sections: GuideSection[]): Placed[] {
  const flat = sections.flatMap((section) => section.pages.map((page) => ({ page, section })));
  return flat.map((x, i) => ({ ...x, prev: flat[i - 1]?.page, next: flat[i + 1]?.page }));
}

function prevNext({ prev, next }: Placed): string {
  const link = (p: GuidePage, rel: 'prev' | 'next', label: string) =>
    `<a class="pn-${rel}" rel="${rel}" href="${esc(p.slug)}.html"><span>${label}</span> ${esc(p.title)}</a>`;
  return `<nav class="prev-next" aria-label="Previous and next in the Guide">
${prev ? link(prev, 'prev', 'Previous') : ''}
${next ? link(next, 'next', 'Next') : ''}
</nav>`;
}

/** One page inside the Guide, with its breadcrumb and previous/next links. */
function guidePage(at: Placed, o: Pick<ShellOptions, 'search' | 'lede' | 'body'>): string {
  return shell({
    ...o,
    title: at.page.title,
    path: `learn/${at.page.slug}.html`,
    description: at.page.summary,
    depth: 1,
    section: 'guide',
    crumbs: [{ label: 'Guide', href: 'index.html' }, { label: at.section.title }],
    body: `${o.body}\n${prevNext(at)}`,
  });
}

/**
 * Tables are wrapped so that a wide one scrolls inside its own card. Making
 * the table itself the scroller needs `display: block`, which stops its
 * columns filling the width.
 */
async function articleHtml(markdown: string): Promise<string> {
  const html = await marked.parse(markdown);
  return html
    .replaceAll('<table>', '<div class="table-wrap"><table>')
    .replaceAll('</table>', '</table></div>');
}

function frontPage(sections: GuideSection[]): string {
  const rows = sections
    .filter((s) => s.pages.length)
    .map((s) => `<section class="guide-section">
  <div><h2>${esc(s.title)}</h2><p>${esc(s.blurb)}</p></div>
  <ul>
${s.pages.map((p) => `    <li><a href="${esc(p.slug)}.html">${esc(p.title)}</a><p>${esc(p.summary)}</p></li>`).join('\n')}
  </ul>
</section>`);
  return `<div class="guide-intro">
<p>Everything you need to choose a model for your own machine. Read it in order if this is new to you, or open the page you need.</p>
<p>By the end you can work out whether a model will run on your machine, which version of it to download, what its scores do and do not tell you, and which one suits your job.</p>
<p>A model you can run at home is not a frontier model. It is free to run, private and available offline, and for many real jobs it is enough.</p>
</div>
${rows.join('\n')}`;
}

/**
 * "Start here" was a page of its own until it merged into the Guide's front
 * page. Its address was public, so it still has to lead somewhere. The site
 * map recognises redirects by this exact http-equiv attribute.
 */
function redirectToGuide(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>This page has moved to the Guide</title>
<meta http-equiv="refresh" content="0; url=index.html">
<link rel="canonical" href="${esc(BASE_URL)}/learn/index.html">
<meta name="robots" content="noindex">
</head>
<body>
<p>This page is now part of the <a href="index.html">Guide</a>.</p>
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

  const sections = loadGuide();
  const placed = readingOrder(sections);

  // Generated pages, keyed by the slug guide.ts lists them under.
  const generated: Record<string, Pick<ShellOptions, 'search' | 'lede' | 'body'>> = {
    benchmarks: {
      search: 'A reference to LLM benchmarks grouped by how much they tell you about models you can run on your own machine. For each test: what it measures, what it does not measure, contamination risk, and the specific trap in reading its score. Covers MMLU, MMLU-Pro, GPQA, AIME, HumanEval+, SWE-bench, Aider Polyglot, BFCL, IFEval, RULER, Arena Elo and others.',
      lede: 'Grouped by whether the score tells you anything useful about a model small enough to run at home. Every entry says what the test does <em>not</em> measure, because that is usually the more informative half.',
      body: glossary(),
    },
    tasks: {
      search: 'A reference of common tasks for locally run language models — coding agents, inline completion, document question answering, structured extraction, long summarisation, creative writing, vision, multilingual work — with the hard requirements each one implies, which benchmarks predict success, and the practical failure mode for each.',
      lede: 'What each kind of work actually demands, split into requirements that can be checked and qualities that can only be estimated.',
      body: profilesPage(),
    },
  };

  for (const at of placed) {
    const { slug, summary } = at.page;
    let content = generated[slug];
    if (at.page.generated !== (content !== undefined)) {
      throw new Error(`guide.ts and build-learn.ts disagree about whether "${slug}" is a generated page`);
    }
    if (!content) {
      const { body } = frontmatter(await readFile(`content/learn/${slug}.md`, 'utf8'));
      content = {
        search: `${summary} An explainer from model-tracker, an open database of language models that run on local hardware.`,
        body: await articleHtml(body),
      };
    }
    await writeFile(`site/learn/${slug}.html`, guidePage(at, content));
  }

  await writeFile(
    'site/learn/index.html',
    shell({
      title: 'Guide',
      path: 'learn/index.html',
      search: 'A guide to choosing and running language models on your own hardware: what a local model is and how to run one, the arithmetic that decides what fits, how to read a benchmark score sceptically, and how to train a tiny model yourself. Plus references for benchmarks and tasks, and a list of free external resources.',
      depth: 1,
      section: 'guide',
      wide: true,
      body: frontPage(sections),
    }),
  );
  await writeFile('site/learn/start-here.html', redirectToGuide());

  const nGenerated = Object.keys(generated).length;
  console.log(`built ${placed.length - nGenerated} articles + ${nGenerated} generated references + index + 1 redirect`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
