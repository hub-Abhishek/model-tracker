/**
 * The Guide's sections and the pages in them, in reading order.
 *
 * One definition, because two things need it: the Guide's own front page, and
 * the sidebar on every page of the site. When each kept its own list, "Start
 * here" and "Learn" ended up introducing the same path twice.
 *
 * Articles declare their section in frontmatter (`stage:`) and their short
 * sidebar label (`nav:`). Order comes from `order:`.
 */
import { readFileSync, readdirSync } from 'node:fs';

const CONTENT = 'content/learn';

export interface GuidePage {
  /** File name under learn/, without the extension. */
  slug: string;
  title: string;
  /** Short label for the sidebar. */
  nav: string;
  summary: string;
  order: number;
  /** True when the page is generated from the dataset, not from an article. */
  generated: boolean;
}

export interface GuideSection {
  id: string;
  title: string;
  blurb: string;
  pages: GuidePage[];
}

const SECTIONS: Omit<GuideSection, 'pages'>[] = [
  { id: 'orient', title: 'The basics', blurb: 'Enough on its own to get a model running.' },
  { id: 'fit', title: 'What fits', blurb: 'The arithmetic that decides whether a model runs on your machine.' },
  { id: 'judge', title: 'How good is it', blurb: 'What published scores say, and do not say, about models this size.' },
  { id: 'build', title: 'Build your own', blurb: 'For when running a model is not enough and you want to see inside one.' },
  { id: 'reference', title: 'Reference', blurb: 'Look things up here when you need them.' },
];

/** Generated pages, which have no frontmatter to declare themselves with. */
const GENERATED: (GuidePage & { stage: string })[] = [
  {
    slug: 'benchmarks', stage: 'reference', order: 80, generated: true, nav: 'Benchmarks',
    title: 'Which benchmark means what',
    summary: 'Every benchmark we track, grouped by whether it tells you anything about a model you can actually run.',
  },
  {
    slug: 'tasks', stage: 'reference', order: 90, generated: true, nav: 'Tasks',
    title: 'Matching a model to a job',
    summary: 'Common tasks, the hard requirements each implies, and what usually goes wrong.',
  },
];

/** Minimal frontmatter reader: `key: value` lines between --- fences. */
export function frontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(m[0].length) };
}

/**
 * Read the Guide. Throws on an article with no known section: it would still
 * be built, but nothing would link to it, and check:links cannot see that — an
 * orphan has no broken link, it has no link at all.
 */
export function loadGuide(): GuideSection[] {
  const pages: (GuidePage & { stage: string })[] = [...GENERATED];
  for (const f of readdirSync(CONTENT).filter((x) => x.endsWith('.md'))) {
    const { meta } = frontmatter(readFileSync(`${CONTENT}/${f}`, 'utf8'));
    const slug = f.replace(/\.md$/, '');
    const title = meta['title'] ?? slug;
    pages.push({
      slug, title, nav: meta['nav'] ?? title, summary: meta['summary'] ?? '',
      order: Number(meta['order'] ?? 99), generated: false, stage: meta['stage'] ?? '',
    });
  }

  const known = SECTIONS.map((s) => s.id);
  const orphans = pages.filter((p) => !known.includes(p.stage));
  if (orphans.length) {
    throw new Error(
      `these articles declare no known stage, so nothing would link to them: ` +
        `${orphans.map((p) => `${p.slug} (stage: ${p.stage || 'absent'})`).join(', ')}. ` +
        `Add "stage: <${known.join(', ')}>" to the frontmatter.`,
    );
  }

  return SECTIONS.map((s) => ({
    ...s,
    pages: pages
      .filter((p) => p.stage === s.id)
      .sort((a, b) => a.order - b.order)
      .map(({ stage: _stage, ...p }) => p),
  }));
}
