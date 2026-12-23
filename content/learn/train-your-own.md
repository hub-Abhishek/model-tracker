---
title: Train a tiny model of your own
summary: The same design as a real model, small enough to train yourself.
order: 85
stage: build
nav: Train a tiny model
---

You cannot train an 8B model from nothing at home. You can train a very small
model with the same design, and that is a good way to see how a real one works.
This page does it with a shrunken Qwen3. You need to be comfortable with a
little Python.

**We have not run this code ourselves yet.** We checked each call against the
source of the libraries it uses, on 23 December 2026. If something fails,
[tell us](https://github.com/hub-abhishek/model-tracker/issues).

## Why not the full size

Two things put it out of reach.

**Memory.** Running a model needs one copy of the weights. Training needs more.
The usual method keeps four numbers for every weight: the weight, the
correction to apply to it, and two running averages of past corrections. At 4
bytes each, that is about 131GB for Qwen3 8B, before any working memory.

**Text.** The Qwen team
[reports](https://arxiv.org/abs/2505.09388) training Qwen3 on 36 trillion
tokens. That takes a data centre.

Changing a model that already exists is a different and much smaller job,
called fine-tuning. This page is about starting from nothing.

## The code

Install the two libraries. TRL brings Transformers and PyTorch with it, and
currently needs Python 3.11 or newer.

```
pip install trl datasets
```

Then save this as a file and run it:

```python
from datasets import load_dataset
from transformers import AutoTokenizer, Qwen3Config, Qwen3ForCausalLM
from trl import SFTConfig, SFTTrainer

# The same design as Qwen3 8B, shrunk to about 82M parameters
config = Qwen3Config(
    vocab_size=151936,         # unchanged
    hidden_size=256,           # 4096 in the real model
    intermediate_size=1024,    # 12288
    num_hidden_layers=4,       # 36
    num_attention_heads=4,     # 32
    num_key_value_heads=2,     # 8
    head_dim=64,               # 128
)

trainer = SFTTrainer(
    model=Qwen3ForCausalLM(config),   # starts from random weights
    processing_class=AutoTokenizer.from_pretrained("Qwen/Qwen3-8B"),
    train_dataset=load_dataset("roneneldan/TinyStories", split="train[:1%]"),
    args=SFTConfig(
        output_dir="tiny-qwen3",
        max_length=512,
        learning_rate=6e-4,    # TRL's own default suits fine-tuning
        save_strategy="no",    # no checkpoints along the way
    ),
)
trainer.train()
trainer.save_model()           # writes the result to tiny-qwen3
```

Three things to know before you start it:

- **It downloads about 1GB of stories.** The code trains on 1% of
  [TinyStories](https://huggingface.co/datasets/roneneldan/TinyStories), about
  21,000 short stories, but the whole set is fetched first. From Qwen3 8B it
  takes only the tokenizer, which splits text into tokens. It does not download
  the 8B weights.
- **It wants a recent GPU.** TRL uses a number format called bf16 by default.
  NVIDIA cards from the RTX 30 series onwards support it directly. Older cards,
  and M1 and M2 Macs, may imitate it in software without telling you, which can
  be slow. If training crawls or stops with a bf16 error, add `bf16=False` to
  `SFTConfig`. With no GPU at all, add `use_cpu=True`, and expect it to be slow.
- **Try a short run first.** Add `max_steps=100` to `SFTConfig` to check that
  everything works before you commit to the full run.

## What each number means

| Setting | Real | Tiny | What it is |
|---|---|---|---|
| `vocab_size` | 151,936 | 151,936 | How many different tokens the model knows |
| `hidden_size` | 4,096 | 256 | How many numbers represent each token inside the model |
| `intermediate_size` | 12,288 | 1,024 | How wide each token is stretched for processing in each layer |
| `num_hidden_layers` | 36 | 4 | How many times the same block is stacked |
| `num_attention_heads` | 32 | 4 | How many separate ways each layer looks back at earlier tokens |
| `num_key_value_heads` | 8 | 2 | How many sets of stored notes those heads share |
| `head_dim` | 128 | 64 | How many numbers each head works with |

The key-value heads are the ones to notice if you run models locally. What they
store is the KV cache. In the real model four heads share each set, and here
two do. Sharing is what keeps [the memory cost of a long
context](context-costs-memory.html) down.

`max_length=512` is not part of the design. It cuts any story longer than 512
tokens, to limit the memory that training needs.

Nor is `learning_rate`, which sets how big a step each correction takes. TRL
defaults to 2e-5, a small step meant for adjusting a model that already works.
Starting from random weights needs bigger ones. We borrowed 6e-4 from
[nanoGPT](https://github.com/karpathy/nanoGPT/blob/master/train.py), a
well-known project for training small models. We have not tuned it for this one.

## Where the parameters are

The formula for this design gives 8,190,735,360 parameters for the real
settings, which matches the published count for Qwen3 8B exactly. For the tiny
settings it gives **81,726,208**, about a hundredth of the size.

The surprise is where they sit:

| Part | Real | Tiny |
|---|---|---|
| Vocabulary tables | 1,244,659,712 (15%) | 77,791,232 (95%) |
| All the layers | 6,946,071,552 (85%) | 3,934,720 (5%) |

A final 4,096 or 256 parameters belong to neither row.

The model has two vocabulary tables. One turns each token into numbers on the
way in. The other scores every token on the way out. Each needs a row for all
151,936 tokens, however small the rest of the model is. We shrank the layers
and kept Qwen's tokenizer, so nearly everything left is vocabulary. The part
that does the thinking is under 4 million parameters.

If you want to go smaller, fewer layers will barely help. Use a tokenizer with
a smaller vocabulary, and set `vocab_size` to match.

These counts say how many numbers there are, not how big the file is. That
depends on how many bits store each one, which is what [the quantisation
labels](quantisation.html) describe.

## What to expect

While it trains, it prints a figure called **loss** every ten steps. Loss
measures how surprised the model is by the next token, so lower is better. A
model that thought every token equally likely would score about 11.9, the
natural logarithm of 151,936. Yours starts from random weights, so expect it to
begin near there and fall. If it does not fall, something is wrong.

Then ask it to continue a story:

```python
from transformers import pipeline

generator = pipeline("text-generation", model="tiny-qwen3")
print(generator("Once upon a time", max_new_tokens=100)[0]["generated_text"])
```

Do not expect a chat assistant. It has only seen children's stories, so it can
only try to continue one. It will not answer questions or follow instructions.
How good the stories are depends on how long you train and on how much of the
data, and we have no result of our own to show you.

Useful things to try: change one number, train again, and compare the loss and
the stories. Doubling the layers and doubling `hidden_size` are good first
experiments, because they change the parameter count in very different ways.

## Going further

- **[Qwen3 from scratch](https://sebastianraschka.com/llms-from-scratch/ch05/11_qwen3/)**
  by Sebastian Raschka builds the design itself in PyTorch, where this page
  lets a library do it.
- **[LLM from Scratch Tutorial – Code & Train Qwen 3](https://www.youtube.com/watch?v=Jaj_SQsF-BI)**
  is a video from freeCodeCamp.org. We have not watched it.
