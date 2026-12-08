import { describe, expect, it } from 'vitest';
import { parseLength } from '../ruler.js';

/**
 * Lives here, not under src/core, because ruler.ts is an ingest module and
 * imports node:fs. Testing it from the core suite made the supposedly pure
 * core tests load the filesystem through the ingest layer — a layering
 * violation that src/__tests__/architecture.test.ts now catches.
 */
describe('parseLength', () => {
  it('reads plain, at-least and below forms', () => {
    expect(parseLength('128K')).toEqual({ tokens: 131072, bound: 'exact' });
    expect(parseLength('>128K')).toEqual({ tokens: 131072, bound: 'at-least' });
    expect(parseLength('<4K')).toEqual({ tokens: 4096, bound: 'below' });
    expect(parseLength('64k')).toEqual({ tokens: 65536, bound: 'exact' });
    expect(parseLength('1M')).toEqual({ tokens: 1048576, bound: 'exact' });
  });

  it('rejects anything it cannot read instead of guessing', () => {
    // A blank cell or a "TBD" must not become a number.
    for (const bad of ['', 'TBD', '-', 'n/a', 'about 32K']) {
      expect(parseLength(bad), bad).toBeUndefined();
    }
  });
});
