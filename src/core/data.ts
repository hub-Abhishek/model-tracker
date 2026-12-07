import { GiB, type Device, type Engine, type TrackedModel } from './types.js';
import devicesJson from '../../data/devices.json' with { type: 'json' };
import enginesJson from '../../data/engines.json' with { type: 'json' };
import modelsJson from '../../data/models.seed.json' with { type: 'json' };

/**
 * Data loading.
 *
 * The JSON files store memory in human-readable GiB because a maintainer
 * editing a spec sheet should be able to type `16`, not `17179869184`. The
 * conversion lives here so that everything downstream deals in bytes only.
 */

interface RawDevice {
  id: string;
  name: string;
  vendor: string;
  kind: string;
  memoryGB: number;
  memoryUsableFraction: number;
  bandwidthGBs: number;
  tflopsFp16: number;
  systemRamGB?: number;
  offloadBandwidthGBs?: number;
  releaseYear: number;
  msrpUsd?: number;
}

function hydrateDevice(r: RawDevice): Device {
  return {
    id: r.id,
    name: r.name,
    vendor: r.vendor as Device['vendor'],
    kind: r.kind as Device['kind'],
    memory: r.memoryGB * GiB,
    memoryUsableFraction: r.memoryUsableFraction,
    bandwidthGBs: r.bandwidthGBs,
    tflopsFp16: r.tflopsFp16,
    releaseYear: r.releaseYear,
    ...(r.systemRamGB !== undefined ? { systemRam: r.systemRamGB * GiB } : {}),
    ...(r.offloadBandwidthGBs !== undefined
      ? { offloadBandwidthGBs: r.offloadBandwidthGBs }
      : {}),
    ...(r.msrpUsd !== undefined ? { msrpUsd: r.msrpUsd } : {}),
  };
}

export const DEVICES: Device[] = (devicesJson.devices as RawDevice[]).map(hydrateDevice);
export const ENGINES: Engine[] = enginesJson.engines as Engine[];

/**
 * Tracked models. Reads the hand-entered seed for now; once the ingest
 * pipeline lands this switches to data/models.json and the seed stays only as
 * a test fixture and offline fallback.
 */
export const MODELS: TrackedModel[] = modelsJson.models as unknown as TrackedModel[];

const MODEL_BY_ID = new Map(MODELS.map((m) => [m.id, m]));

export function getModel(id: string): TrackedModel {
  const m = MODEL_BY_ID.get(id);
  if (!m) throw new Error(`Unknown model id: ${id}`);
  return m;
}

const DEVICE_BY_ID = new Map(DEVICES.map((d) => [d.id, d]));
const ENGINE_BY_ID = new Map(ENGINES.map((e) => [e.id, e]));

export function getDevice(id: string): Device {
  const d = DEVICE_BY_ID.get(id);
  if (!d) throw new Error(`Unknown device id: ${id}`);
  return d;
}

export function getEngine(id: string): Engine {
  const e = ENGINE_BY_ID.get(id);
  if (!e) throw new Error(`Unknown engine id: ${id}`);
  return e;
}

/**
 * The engine a given device would realistically use by default. Saves the UI
 * from asking a question most users cannot answer.
 */
export function defaultEngineFor(device: Device): Engine {
  switch (device.vendor) {
    case 'apple':
      return getEngine('llama-cpp-metal');
    case 'amd':
      return getEngine(device.kind === 'unified' ? 'llama-cpp-rocm' : 'llama-cpp-rocm');
    case 'nvidia':
      return getEngine('llama-cpp-cuda');
    default:
      return getEngine(device.kind === 'cpu' ? 'llama-cpp-cpu' : 'llama-cpp-cuda');
  }
}
