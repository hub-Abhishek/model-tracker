/**
 * The shared page shell for every statically generated page.
 *
 * Extracted so the learning section, the model pages and the site map cannot
 * drift apart in navigation or head tags — the most common way a static site
 * ends up with three slightly different headers.
 */

import { BASE_URL, PRIVATE, REPO_URL } from './site-config.js';

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface ShellOptions {
  title: string;
  /** Two to four plain sentences for the search meta tag. */
  search: string;
  /** Directory depth below site/, so relative links resolve. */
  depth: number;
  /** Path from the site root, e.g. "models/qwen3-8b.html". For canonical and og:url. */
  path?: string;
  /** Short description for search results and link previews, ~155 chars. */
  description?: string;
  body: string;
  lede?: string;
  eyebrow?: string;
  /** Extra <style> or <link> for this page only. */
  head?: string;
  /** Wider wrap for tabular pages. */
  wide?: boolean;
}

/**
 * The global navigation, exported because `scripts/build-map.ts` writes its
 * own document rather than going through `shell` — it needs a wider page — and
 * repeated the nav by hand, which promptly drifted when a link was added.
 * `up` is the relative prefix back to the deploy root ('' or '../').
 */
export function topnav(up: string): string {
  return `<nav class="topnav">
  <a class="home" href="${up}index.html">Local LLM Fit Engine</a>
  <a href="${up}models/index.html">Models</a>
  <a href="${up}learn/start-here.html">Start here</a>
  <a href="${up}learn/index.html">Learn</a>
  <a href="${up}map.html">Site map</a>
</nav>`;
}

export function shell(o: ShellOptions): string {
  const up = '../'.repeat(o.depth);
  // A canonical URL stops the same page being indexed under several paths,
  // and og tags decide what a shared link looks like. Both need an absolute
  // URL, which is why the site's base lives in one module.
  const canonical = o.path !== undefined ? `${BASE_URL}/${o.path === 'index.html' ? '' : o.path}` : undefined;
  const desc = o.description ?? o.search.split(/(?<=\.)\s+/)[0] ?? '';
  const noindex = PRIVATE ? '<meta name="robots" content="noindex, nofollow">\n' : '';
  const social = canonical
    ? `${noindex}<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="model-tracker">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta name="twitter:card" content="summary">
<meta name="description" content="${esc(desc)}">`
    : noindex;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="claude:search" content="${esc(o.search)}">
${social}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${up}learn.css">
${o.wide ? '<style>.wrap { max-width: 1000px; }</style>' : ''}
${o.head ?? ''}
</head>
<body>
<div class="wrap">
${topnav(up)}
<article>
${o.eyebrow ? `<p class="eyebrow">${esc(o.eyebrow)}</p>` : ''}
<h1>${esc(o.title)}</h1>
${o.lede ? `<p class="lede">${o.lede}</p>` : ''}
${o.body}
</article>
<footer>
  <p>Part of <a href="${up}index.html">model-tracker</a>, an open database of
  locally runnable language models. Memory figures are computed from each
  model's architecture; speed is modelled from device bandwidth and is not
  measured.</p>
  <p><a href="${REPO_URL}">Source on GitHub</a> ·
  <a href="${BASE_URL}/data/models.json">open data</a> ·
  code Apache-2.0, data CC BY 4.0</p>
</footer>
</div>
</body>
</html>
`;
}

/**
 * A consistent empty state.
 *
 * Every gap in this dataset gets one of these rather than a blank cell or a
 * zero, because "nobody has measured this" and "this scored badly" must never
 * look the same.
 */
export function empty(what: string, why?: string): string {
  return `<p class="empty-state"><strong>${esc(what)}</strong>${why ? ` ${esc(why)}` : ''}</p>`;
}
