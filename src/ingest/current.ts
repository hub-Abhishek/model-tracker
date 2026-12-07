import { readFile } from 'node:fs/promises';
import type { TrackedModel } from '../core/types.js';
import seedJson from '../../data/models.seed.json' with { type: 'json' };

/**
 * The model records currently on disk.
 *
 * Reads the generated data/models.json when it exists and falls back to the
 * hand-entered seed. Read at runtime rather than imported, because
 * models.json is generated and must not be a build-time dependency of the
 * pipeline that generates it.
 *
 * Both the architecture refresh (as the "previous" state, for diffing) and the
 * ratings refresh (for name matching) must go through here. An earlier version
 * had the ratings matcher import the seed directly, so corrected aliases in
 * the registry were silently ignored.
 */
export async function loadCurrentModels(path = 'data/models.json'): Promise<TrackedModel[]> {
  try {
    const text = await readFile(path, 'utf8');
    const parsed = JSON.parse(text) as { models?: TrackedModel[] };
    if (parsed.models?.length) return parsed.models;
  } catch {
    // not generated yet
  }
  return seedJson.models as unknown as TrackedModel[];
}
