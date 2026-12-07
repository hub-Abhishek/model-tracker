# Data licence

The **code** in this repository is licensed under Apache-2.0; see [LICENSE](LICENSE).

The **data** — everything in `data/`, and the copies published at `/data/` on
the site — is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).

You may share and adapt it, including commercially, provided you give
attribution. Suggested form:

> Model and device data from model-tracker, CC BY 4.0.

## What the data contains, and where it came from

Attribution matters here in both directions, so the provenance is explicit:

| File | Origin |
|---|---|
| `data/models.json` | Architectures and parameter counts read from each model's own `config.json` and the HuggingFace API. Facts about third-party models. |
| `data/devices.json` | Hand-compiled from vendor specification sheets. Facts about third-party hardware. |
| `data/ratings.json` | Benchmark scores published by the sources named in `data/sources.json`. **Each row carries `sourceUrl`.** Reproduced as factual measurements with attribution; if you republish them, carry the attribution too, and check the originating source's own terms. |
| `data/context.json` | Effective context lengths from [RULER](https://github.com/NVIDIA/RULER), Apache-2.0. |
| `data/benchmarks.json`, `data/profiles.json`, `data/engines.json`, `data/registry.json` | Written for this project. The editorial judgements — what a benchmark does not measure, which are useful for local models, what a task demands — are ours. |

## What this licence does not cover

- The **models** themselves. Each carries its own licence, recorded in
  `data/models.json` and shown on its page. Several are not simply permissive:
  Llama has a monthly-active-user clause and Gemma has a use policy. Read the
  model's licence before using it, not ours.
- **Benchmark datasets and leaderboards** linked from the site. We record
  published figures with attribution; we do not redistribute their data.
- The **prose** in `content/learn/`, which is part of the code licence
  (Apache-2.0) rather than the data licence.
