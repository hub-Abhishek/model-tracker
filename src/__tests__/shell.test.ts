import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { injectShell } from '../../scripts/build-nav.js';
import { shell, shellHead, sidebar } from '../../scripts/shell.js';

/**
 * The sidebar is on every page, so a mistake in it is a mistake everywhere,
 * and none of these would stop the build.
 */

const currents = (html: string) =>
  [...html.matchAll(/href="([^"]+)" aria-current="([^"]+)"/g)].map((m) => [m[1], m[2]]);

describe('the sidebar', () => {
  it('marks the page itself and the section around it differently', () => {
    expect(currents(sidebar({ up: '../', section: 'guide', path: 'learn/quantisation.html' }))).toEqual([
      ['../learn/index.html', 'true'],
      ['../learn/quantisation.html', 'page'],
    ]);
    expect(currents(sidebar({ up: '../', section: 'models', path: 'models/index.html' }))).toEqual([
      ['../models/index.html', 'page'],
    ]);
  });

  it('marks nothing on a page outside the three sections', () => {
    expect(currents(sidebar({ up: './', path: 'map.html' }))).toEqual([]);
  });

  it('lists the Guide only inside the Guide', () => {
    expect(sidebar({ up: '../', section: 'guide' })).toContain('nav-tree');
    expect(sidebar({ up: '../', section: 'models' })).not.toContain('nav-tree');
  });
});

describe('the shell', () => {
  it('escapes breadcrumbs and never links the last one', () => {
    const html = shell({
      title: 'T', search: 'S.', depth: 1, body: '',
      crumbs: [{ label: 'A & B', href: 'a.html' }, { label: 'Here', href: 'here.html' }],
    });
    expect(html).toContain('<p class="crumb"><a href="a.html">A &amp; B</a> / Here</p>');
  });

  it('reads the same storage key before first paint as nav.ts writes', async () => {
    const key = /const SIDEBAR_KEY = '([^']+)'/.exec(await readFile('src/web/nav.ts', 'utf8'))?.[1];
    expect(key).toBeTruthy();
    expect(shellHead('./')).toContain(`getItem('${key}')`);
  });
});

describe('injecting into the front page', () => {
  it('is idempotent and touches only the marked regions', async () => {
    const once = injectShell(await readFile('site/index.html', 'utf8'));
    expect(injectShell(once)).toBe(once);
    expect(once).toContain('id="device"');
  });

  it('refuses a page that has lost its markers', () => {
    expect(() => injectShell('<html></html>')).toThrow(/markers/);
  });
});
