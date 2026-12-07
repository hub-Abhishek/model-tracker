/**
 * Where the site lives.
 *
 * One definition, used by every generator for canonical and Open Graph tags
 * and by the sitemap. In CI it comes from the Pages action; locally it falls
 * back to the deployed URL so generated pages are correct without any setup.
 *
 * `site/index.html` is hand-written and carries these tags literally, so it
 * cannot read this value. `npm run check:links` asserts the two agree and
 * fails if they drift — a guard instead of indirection.
 */
export const BASE_URL = (
  process.env['SITE_URL'] ?? 'https://hub-abhishek.github.io/model-tracker'
).replace(/\/$/, '');

export const REPO_URL = 'https://github.com/hub-abhishek/model-tracker';

/**
 * Private mode: `PRIVATE=1 npm run build`.
 *
 * For the awkward middle state where the site is still on a public host but
 * should not be found. It tells crawlers to stay away and suppresses the
 * sitemap.
 *
 * What it is NOT: access control. A GitHub Pages site is publicly readable
 * whatever the repository's visibility — even on Pro and Team, where a private
 * repo may publish Pages, the published site stays public. Only Enterprise
 * Cloud can restrict who may view one. So this mode reduces discoverability,
 * not access. Anyone with the URL can still read everything.
 *
 * `site/index.html` is hand-written and carries no conditional tags, so for
 * that page the protection is robots.txt alone. That is why this mode writes a
 * blanket Disallow rather than relying on per-page tags.
 */
export const PRIVATE = process.env['PRIVATE'] === '1';
