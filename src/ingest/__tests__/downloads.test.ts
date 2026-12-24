import { describe, expect, it } from 'vitest';
import { downloadsFrom } from '../models.js';

const f = (path: string, size: number) => ({ path, size });

describe('downloadsFrom', () => {
  it('sums the parts of a split build', () => {
    const d = downloadsFrom('Big-70B', 'x/Big-70B-GGUF', [
      f('Q6_K/Big-70B-Q6_K-00001-of-00002.gguf', 40),
      f('Q6_K/Big-70B-Q6_K-00002-of-00002.gguf', 17),
    ]);
    expect(d).toEqual([{ quant: 'q6_k', repo: 'x/Big-70B-GGUF', bytes: 57, parts: 2 }]);
  });

  it('counts a build once when a repo has it both whole and split', () => {
    // Qwen2.5-Coder does this. Adding both together doubled the size.
    const d = downloadsFrom('Coder-7B', 'x/r', [
      f('coder-7b-q4_k_m-00001-of-00002.gguf', 3),
      f('coder-7b-q4_k_m-00002-of-00002.gguf', 1),
      f('coder-7b-q4_k_m.gguf', 4),
    ]);
    expect(d).toEqual([{ quant: 'q4_k_m', repo: 'x/r', bytes: 4, parts: 1 }]);
  });

  it('ignores other files under similar names', () => {
    // A draft model in the gpt-oss repo was read as a 0.9GB gpt-oss 20B.
    expect(downloadsFrom('gpt-oss-20b', 'x/r', [
      f('draft-gpt-oss-20b-Q8_0.gguf', 1),
      f('mmproj-gpt-oss-20b-f16.gguf', 1),
      f('gpt-oss-20b-UD-Q4_K_M.gguf', 1),
      f('gpt-oss-20b-Q8_0-f16.gguf', 1),
    ])).toEqual([]);
  });
});
