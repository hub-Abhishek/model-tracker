# Site redesign

**Status: built, except the home page**, which still has its old content. This records what was decided on 2026-12-23, so the build does
not have to work it out again.

Mockups are in `docs/mockups/`, one image per page. The files in
`docs/mockups/source/` are the editable originals; they open in the design
canvas they were made in, not directly in a browser. Model figures in them came
from the fit engine on 2026-12-23. They are a snapshot, not a data source.

Who it is for: `docs/ROADMAP.md` § Who this is for.

## Structure

| Section | Question it answers | Notes |
|---|---|---|
| **Find a model** (home) | What should I run? | Machine and job first. Short list, then the full table. Engine and KV cache move under Advanced. |
| **Models** | Tell me about this one | Searchable list, then a page per model |
| **Guide** | Explain this to me | The basics · What fits · How good is it · Build your own · Reference |

- **Navigation is a collapsible sidebar**, and a slide-out menu on phones. The
  Guide's articles are listed in it only while the reader is in the Guide.
- **The sidebar remembers the visitor's machine**, so every page can answer for
  it. This needs browser storage, and pages must still work without it.
- **Start here merges into the Guide's front page.** The old address redirects.
- Page addresses stay under `/learn/` and `/models/` so existing links work.
- The site map, open data and GitHub links move to the footer.

## The model page

Top to bottom: name and facts, links out, **Where do you want to run it?**, then
two tabs.

**Where do you want to run it?** offers My computer, Cloud GPU and Raspberry Pi.
It sits above the tabs because it changes the figures, instructions and code in
both.

| Tab | Contents |
|---|---|
| **Use it** | Run it · How good is it? · How it's built · Versions and machines · Watch |
| **Build with it** | Fine-tune it · a link to the Guide's training article · Watch or read |

Each tab needs its own address, so it can be linked to. Both tabs' content must
be in the HTML, so search engines and readers without JavaScript get it.

### What belongs here

> If the content would be the same for every model, it belongs in the Guide.
> The model page carries only what changes with the model.

So the model page has the filled-in command, and the Guide explains what LoRA
is. Training a tiny model failed this test, because only the config numbers
change between models, so the owner moved it to the Guide on 2026-12-23.

## Architecture visuals are swappable

The diagram has fixed parts (embedding, attention, feed-forward, output). The
page owns the frame, title, explanation and parameter shares. **Each picture is
a separate piece that knows nothing about the page.** The mockup proves this
with two attention visuals and a switch between them.

The rules a visual follows:

1. **It receives the model's architecture data and nothing else.** No fetching,
   and no model names written into it.
2. **It returns a self-contained picture** with a text description for screen
   readers. It fills the width it is given and sets its own height.
3. **It uses the site's colour variables**, so it follows light and dark themes.
4. **It draws only what the data supports.** Attention weights, for example,
   are not in a config file, so a visual must not appear to show them.
5. **It is registered in one list** saying which part it draws and which
   architectures it suits. The first match wins. With no match, the page shows
   the explanation without a picture.

Replacing the attention visual then means adding one file and changing one line.
The page and the other visuals are untouched.

This is needed from the first version, not only for later. Mixture-of-experts
models need a different feed-forward picture, and models with sliding-window
attention need a different attention picture.

## Still open

- **No snippet has been run.** Each says so on the page. Remove the line from a
  template in `src/web/commands.ts` once that template has been run.
- **Fine-tuning memory is not calculated.** The page says so.
- **Only Qwen3 8B has hand-picked links and videos.** Add them to other models
  in `data/registry.json` under `links` and `videos`. Nobody has watched the
  videos.
- **Many downloads are not published by the model's maker.** The page names who
  made each one.
- **Memory is shown in units of 1024³ and downloads in units of 1000³**, both
  labelled GB. Downloads match what Hugging Face shows; memory matches what a
  "16GB" machine means.

## Build order

1. Sidebar, menu and Guide merge. *Built 2026-12-23.*
2. Model page: place chooser, tabs and commands from templates. *Built
   2026-12-23.*
3. Architecture visuals. *Built 2026-12-23, four pictures.*
4. Home page short list. The rules for it are not settled: on a 16GB M4 they
   give only two picks for general chat.
