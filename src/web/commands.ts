/**
 * The commands and code on a model page, one template per tool.
 *
 * Written once and filled in per model, because hand-written code for every
 * model would be out of date within weeks. Used by the generator and by the
 * page itself, which fills them in again when the visitor changes machine.
 *
 * Nothing here has been run by us. UNTESTED says so under every snippet;
 * remove it from a template only after running that template.
 */
export interface Snippet {
  label: string;
  /** Where to type it. */
  where: string;
  code: string;
  note: string;
}

export interface Build {
  /** As the file names spell it, e.g. Q5_K_M. */
  label: string;
  repo: string;
  bytes: number;
  parts: number;
}

const UNTESTED = 'Based on the official docs. We have not run it ourselves yet.';
const GATED = 'You must accept the licence on Hugging Face and run `hf auth login` first. ';
const ASK = 'Explain what a KV cache is in two sentences.';

export function ollama(b: Build): Snippet {
  return {
    label: 'Ollama', where: 'Terminal',
    code: `ollama run hf.co/${b.repo}:${b.label}`,
    note: `Install Ollama first. ${UNTESTED}`,
  };
}

export function lmStudio(b: Build): Snippet {
  return {
    label: 'LM Studio', where: 'Search for this inside LM Studio',
    code: b.repo,
    note: `Then choose the ${b.label} version to download. ${UNTESTED}`,
  };
}

export function llamaCpp(b: Build, context?: number): Snippet {
  const c = context ? ` -c ${context}` : '';
  return {
    label: 'llama.cpp', where: 'Terminal',
    code: `# Chat in the terminal
llama cli -hf ${b.repo}:${b.label}${c}

# Or start a server that other apps can use
llama serve -hf ${b.repo}:${b.label}${c}`,
    note: `Install llama.cpp first. ${UNTESTED}`,
  };
}

export function mlxPython(repo: string): Snippet {
  return {
    label: 'Python', where: 'Python, with MLX',
    code: `# pip install mlx-lm
from mlx_lm import load, generate

model, tokenizer = load("${repo}")

messages = [{"role": "user", "content": "${ASK}"}]
prompt = tokenizer.apply_chat_template(messages, add_generation_prompt=True)

print(generate(model, tokenizer, prompt=prompt, max_tokens=1024))`,
    note: `MLX is made for Apple chips. This is a 4-bit version, so its memory and speed differ from the figures above. ${UNTESTED}`,
  };
}

/** Every way to run one build on the visitor's own computer. */
export function computerSnippets(b: Build, o: { apple: boolean; mlxRepo?: string | undefined }): Snippet[] {
  return [
    // Ollama cannot pull a build that is split into several files.
    ...(b.parts === 1 ? [ollama(b)] : []),
    lmStudio(b),
    llamaCpp(b),
    ...(o.apple && o.mlxRepo ? [mlxPython(o.mlxRepo)] : []),
  ];
}

export function cloudSnippets(o: { repo: string; gated: boolean; vision: boolean; context: number }): Snippet[] {
  const gate = o.gated ? GATED : '';
  return [
    {
      label: 'vLLM server', where: 'Terminal on the rented machine',
      code: `pip install vllm

vllm serve ${o.repo} --max-model-len ${o.context}`,
      note: `${gate}Other apps can then call it like the OpenAI API. Keep the port private or add a key. ${UNTESTED}`,
    },
    // Models that also read images load through a different class.
    ...(o.vision ? [] : [{
      label: 'Python', where: 'Python, with Transformers',
      code: `# pip install transformers accelerate
from transformers import pipeline

chat = pipeline("text-generation", model="${o.repo}", dtype="auto", device_map="auto")

messages = [{"role": "user", "content": "${ASK}"}]
print(chat(messages, max_new_tokens=1024)[0]["generated_text"][-1]["content"])`,
      note: `${gate}${UNTESTED}`,
    }]),
  ];
}

const EXAMPLE_LINE = '{"messages": [{"role": "user", "content": "..."}, {"role": "assistant", "content": "..."}]}';

export function tuneMlx(repo: string): Snippet {
  return {
    label: 'MLX', where: 'Terminal, with MLX',
    code: `pip install "mlx-lm[train]"

# data/train.jsonl and data/valid.jsonl have one example per line:
# ${EXAMPLE_LINE}

mlx_lm.lora --model ${repo} --train --data ./data --iters 600

# Try the result
mlx_lm.generate --model ${repo} \\
  --adapter-path adapters --prompt "..."`,
    note: UNTESTED,
  };
}

export function tuneTrl(repo: string, id: string, gated: boolean): Snippet {
  return {
    label: 'TRL', where: 'Python, with TRL',
    code: `# pip install trl peft datasets
from datasets import load_dataset
from peft import LoraConfig
from trl import SFTConfig, SFTTrainer

# train.jsonl has one example per line:
# ${EXAMPLE_LINE}
data = load_dataset("json", data_files="train.jsonl", split="train")

trainer = SFTTrainer(
    model="${repo}",
    train_dataset=data,
    peft_config=LoraConfig(target_modules="all-linear"),
    args=SFTConfig(output_dir="${id}-lora", learning_rate=1e-4),
)
trainer.train()
trainer.save_model()`,
    note: `${gated ? GATED : ''}${UNTESTED}`,
  };
}
