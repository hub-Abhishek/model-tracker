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
