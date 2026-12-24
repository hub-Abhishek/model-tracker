/**
 * The shared page shell for every statically generated page.
 *
 * Extracted so the learning section, the model pages and the site map cannot
 * drift apart in navigation or head tags — the most common way a static site
 * ends up with three slightly different headers.
 */

import { esc } from '../src/web/html.js';
import { loadGuide, type GuideSection } from './guide.js';
import { BASE_URL, PRIVATE, REPO_URL } from './site-config.js';

export { esc };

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
  /** Breadcrumb shown in place of the eyebrow. The last item is where you are, so it is never a link. */
  crumbs?: { label: string; href?: string }[];
  /** Extra <style> or <link> for this page only. */
  head?: string;
  /** Wider wrap for tabular pages. */
  wide?: boolean;
  /** The page's own script, which must include nav.ts. Defaults to nav.js alone. */
  script?: string;
  /** Which sidebar section this page belongs to. Omit for pages in none (404, site map). */
  section?: Section;
}

/** The three sections of the site. Everything in the sidebar hangs off these. */
export type Section = 'find' | 'models' | 'guide';

const icon = (paths: string, cls = 'nav-icon'): string =>
  `<svg class="${cls}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ICONS = {
  find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  models: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  guide: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  rail: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9.5 4.5v15"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  machine: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3"/>',
};

// Read once per build: every Guide page lists the whole Guide.
let guideCache: GuideSection[] | undefined;
const guide = (): GuideSection[] => (guideCache ??= loadGuide());

/**
 * What every page needs in its <head> for the sidebar.
 *
 * The script is inline and runs before the body exists, because a remembered
 * collapse applied any later shows the wide sidebar for one frame. It also
 * marks the page as scripted: the buttons and the phone drawer exist only
 * under `.js`, so without JavaScript the links are simply there. The key is
 * repeated in src/web/nav.ts, and src/__tests__/shell.test.ts checks they agree.
 */
export function shellHead(up: string): string {
  return `<link rel="stylesheet" href="${up}shell.css">
<script>(function(c){c.add('js');try{if(localStorage.getItem('model-tracker:sidebar')==='collapsed')c.add('nav-collapsed')}catch(e){}})(document.documentElement.classList)</script>`;
}

/**
 * The sidebar, and the phone's top bar and backdrop. The only definition of
 * the site's navigation: generated pages get it from `shell`, and
 * scripts/build-nav.ts writes it into the hand-written front page.
 *
 * `up` is the relative prefix back to the deploy root ('./' or '../').
 * `path` is the page's own path from the root, used to mark the current link.
 */
export function sidebar(o: { up: string; section?: Section | undefined; path?: string | undefined }): string {
  const { up, section, path } = o;
  // "page" for the page itself, "true" for the section that contains it, so a
  // screen reader is not told that two different links are both this page.
  const current = (href: string, inSection = false): string =>
    href === path ? ' aria-current="page"' : inSection ? ' aria-current="true"' : '';
  const main = (id: Section, href: string, label: string): string =>
    `<a class="nav-link" href="${up}${href}"${current(href, section === id)}>${icon(ICONS[id])}<span class="nav-text">${label}</span></a>`;

  const tree =
    section === 'guide'
      ? `
      <div class="nav-tree">
${guide()
  .filter((s) => s.pages.length)
  .map(
    (s) => `        <p class="nav-group" id="nav-${s.id}">${esc(s.title)}</p>
        <ul aria-labelledby="nav-${s.id}">
${s.pages
  .map((p) => `          <li><a href="${up}learn/${p.slug}.html"${current(`learn/${p.slug}.html`)}>${esc(p.nav)}</a></li>`)
  .join('\n')}
        </ul>`,
  )
  .join('\n')}
      </div>`
      : '';

  return `<a class="skip-link" href="#main">Skip to content</a>
<div class="topbar">
  <button type="button" class="nav-button" id="nav-open" aria-label="Open menu" aria-expanded="false" aria-controls="sidebar">${icon(ICONS.menu)}</button>
  <a class="wordmark" href="${up}index.html">Model Tracker</a>
</div>
<div class="nav-backdrop" id="nav-backdrop"></div>
<nav class="sidebar" id="sidebar" aria-label="Main">
  <div class="nav-head">
    <a class="wordmark" href="${up}index.html">Model Tracker</a>
    <button type="button" class="nav-button" id="nav-collapse" aria-label="Collapse sidebar" aria-expanded="true" aria-controls="sidebar">${icon(ICONS.rail)}</button>
    <button type="button" class="nav-button" id="nav-close" aria-label="Close menu">${icon(ICONS.close)}</button>
  </div>
  <ul class="nav-list">
    <li>${main('find', 'index.html', 'Find a model')}</li>
    <li>${main('models', 'models/index.html', 'Models')}</li>
    <li>${main('guide', 'learn/index.html', 'Guide')}${tree}</li>
  </ul>
  <div class="nav-machine">
    <span class="nav-machine-label">Your machine</span>
    <span class="nav-machine-name" id="nav-machine-name">Not chosen yet</span>
    <a class="nav-machine-link" id="nav-machine-link" href="${up}index.html#device">${icon(ICONS.machine)}<span class="nav-text"><span id="nav-machine-action">Choose</span><span class="visually-hidden"> your machine</span></span></a>
  </div>
</nav>`;
}

/** The secondary links, which used to crowd the main navigation. */
export function footerLinks(up: string): string {
  return `<p class="site-links">
  <a href="${up}map.html">Site map</a>
  <a href="${up}data/models.json">Open data</a>
  <a href="${REPO_URL}">GitHub</a>
</p>`;
}

/**
 * If a script fails to load, drop back to the no-JavaScript layout. Otherwise
 * the page would show a menu button that does nothing and hide every link
 * behind it.
 */
export const SCRIPT_FALLBACK = `onerror="document.documentElement.classList.remove('js','nav-collapsed')"`;

function breadcrumb(crumbs: NonNullable<ShellOptions['crumbs']>): string {
  const items = crumbs.map(({ label, href }, i) =>
    href && i < crumbs.length - 1 ? `<a href="${esc(href)}">${esc(label)}</a>` : esc(label),
  );
  return `<p class="crumb">${items.join(' / ')}</p>`;
}

export function shell(o: ShellOptions): string {
  const up = '../'.repeat(o.depth) || './';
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
${shellHead(up)}
${o.head ?? ''}
</head>
<body>
<!-- nav:start -->
${sidebar({ up, section: o.section, path: o.path })}
<!-- nav:end -->
<div class="wrap${o.wide ? ' wide' : ''}">
<main id="main" tabindex="-1">
<article>
${o.crumbs?.length ? breadcrumb(o.crumbs) : o.eyebrow ? `<p class="eyebrow">${esc(o.eyebrow)}</p>` : ''}
<h1>${esc(o.title)}</h1>
${o.lede ? `<p class="lede">${o.lede}</p>` : ''}
${o.body}
</article>
</main>
<footer>
  <p>Part of <a href="${up}index.html">model-tracker</a>, an open database of
  locally runnable language models. Memory figures are computed from each
  model's architecture; speed is modelled from device bandwidth and is not
  measured.</p>
  <p>Code Apache-2.0, data CC BY 4.0.</p>
  ${footerLinks(up)}
</footer>
</div>
<script src="${up}${o.script ?? 'nav.js'}" ${SCRIPT_FALLBACK}></script>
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
