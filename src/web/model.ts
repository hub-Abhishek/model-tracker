/**
 * Behaviour of a model page: the place chooser, the machine picker, the two
 * tabs, the architecture diagram and the copy buttons.
 *
 * Replaces nav.js on these pages, since importing nav.ts sets up the sidebar.
 * It must not import the dataset: each page carries only its own model's
 * figures, already worked out at build time.
 */
import { onMachineChanged, rememberMachine, rememberedMachine } from './nav.js';
import { fitLine, runOnComputer, tuneOnComputer, type PageData } from './model-view.js';

const all = <T extends HTMLElement>(sel: string, root: ParentNode = document): T[] =>
  Array.from(root.querySelectorAll<T>(sel));
const byId = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

const data = JSON.parse(byId('model-data')?.textContent ?? '{}') as PageData;

/** Press one button of a set, and show only what it stands for. */
function press(buttons: HTMLElement[], on: HTMLElement): void {
  for (const b of buttons) b.setAttribute('aria-pressed', String(b === on));
}

// --- where to run it --------------------------------------------------------

const places = all('[data-place-button]');

function showPlace(place: string): void {
  const on = places.find((b) => b.dataset['placeButton'] === place);
  if (!on) return;
  press(places, on);
  for (const el of all('[data-place]')) el.hidden = el.dataset['place'] !== place;
}

// --- the visitor's machine --------------------------------------------------

const picker = byId<HTMLSelectElement>('machine');

function showMachineFigures(): void {
  const saved = rememberedMachine();
  const chosen = data.rows.find((r) => r.id === saved?.id);
  const row = chosen ?? data.rows.find((r) => r.id === picker?.dataset['example']);
  if (!row || !picker) return;
  // The example entry goes once a real choice exists, as on the front page.
  if (chosen && picker.options[0]?.value === '') picker.remove(0);
  picker.value = chosen ? chosen.id : '';
  const run = byId('run-computer');
  const tune = byId('tune-computer');
  const sub = byId('computer-sub');
  if (run) run.innerHTML = runOnComputer(data, row);
  if (tune) tune.innerHTML = tuneOnComputer(data, row);
  if (sub) sub.textContent = chosen ? fitLine(row) : 'Choose your machine to see if it fits.';
}

picker?.addEventListener('change', () => {
  const row = data.rows.find((r) => r.id === picker.value);
  if (!row) return;
  rememberMachine({ id: row.id, name: row.name });
  showMachineFigures();
});
onMachineChanged(showMachineFigures);

// --- tabs -------------------------------------------------------------------

const tabs = all('[role="tab"]');

function showTab(tab: HTMLElement): void {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = byId(t.getAttribute('aria-controls') ?? '');
    if (panel) panel.hidden = !on;
  }
}

/** Open whichever tab the address points at, or into. */
function followHash(): void {
  const target = location.hash.length > 1 ? byId(decodeURIComponent(location.hash.slice(1))) : null;
  const panel = target?.closest('[role="tabpanel"]');
  const tab = tabs.find((t) => t.getAttribute('aria-controls') === panel?.id);
  if (tab) {
    showTab(tab);
    // The browser tried to scroll before the panel was visible.
    if (target !== panel) target?.scrollIntoView();
  } else if (!location.hash && tabs[0]) showTab(tabs[0]);
}

for (const [i, tab] of tabs.entries()) {
  tab.addEventListener('click', () => {
    showTab(tab);
    // Each tab has its own address, without a new Back step or a jump.
    history.replaceState(history.state, '', `#${tab.getAttribute('aria-controls')}`);
  });
  tab.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const next = step && tabs[(i + step + tabs.length) % tabs.length];
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.click();
  });
}
addEventListener('hashchange', followHash);

// --- the diagram, tools, and copying ----------------------------------------

const parts = all('[data-part-button]');

document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('button');
  if (!b) return;

  if (b.dataset['placeButton']) showPlace(b.dataset['placeButton']);
  if (b.dataset['go']) {
    showPlace(b.dataset['go']);
    places.find((x) => x.dataset['placeButton'] === b.dataset['go'])?.focus();
  }

  if (b.dataset['partButton']) {
    press(parts, b);
    for (const p of all('[data-part]')) p.hidden = p.dataset['part'] !== b.dataset['partButton'];
    for (const s of all('[data-share]')) s.classList.toggle('on', s.dataset['share'] === b.dataset['partButton']);
  }

  const group = b.closest('.snippets');
  if (group && b.dataset['tool'] !== undefined) {
    press(all('[data-tool]', group), b);
    for (const s of all('.snip', group)) s.classList.toggle('on', s.dataset['snip'] === b.dataset['tool']);
  }

  if (b.classList.contains('copy')) void copy(b);
});

async function copy(button: HTMLElement): Promise<void> {
  const code = button.closest('.code')?.querySelector('code');
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code.textContent ?? '');
    button.textContent = 'Copied';
  } catch {
    // Refused, or not a secure page. Selecting it leaves one key press to go.
    getSelection()?.selectAllChildren(code);
    button.textContent = 'Selected: copy it now';
  }
  setTimeout(() => (button.textContent = 'Copy'), 2000);
}

// Someone whose saved machine is a Pi has already said where they run things.
showPlace(rememberedMachine()?.id.startsWith('raspberry-pi') ? 'pi' : 'computer');
showMachineFigures();
if (parts[1]) parts[1].click();
if (tabs[0]) showTab(tabs[0]);
followHash();
