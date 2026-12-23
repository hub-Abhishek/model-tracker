/**
 * Sidebar behaviour, on every page: collapse, the phone drawer, and the
 * remembered machine.
 *
 * Bundled alone as site/nav.js for the generated pages, and pulled into the
 * front page's bundle by app.ts. It must not import the dataset: that would
 * put the whole database on every page. That is why the machine is stored with
 * its name rather than looked up by id.
 *
 * Every storage call is guarded. Browsers can refuse storage by throwing on
 * access, and the site has to work the same without it, just forgetful.
 */

const SIDEBAR_KEY = 'model-tracker:sidebar';
const MACHINE_KEY = 'model-tracker:machine';

export interface Machine {
  id: string;
  name: string;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not remembered. Nothing else depends on it.
  }
}

/** The stored machine, or null when there is none or it is not readable. */
export function rememberedMachine(): Machine | null {
  try {
    const m: unknown = JSON.parse(read(MACHINE_KEY) ?? 'null');
    if (m && typeof m === 'object' && 'id' in m && 'name' in m &&
        typeof m.id === 'string' && typeof m.name === 'string' && m.name) {
      return { id: m.id, name: m.name };
    }
  } catch {
    // Not our JSON. Treat it as nothing stored.
  }
  return null;
}

/** Remember a machine, or forget it with null, and update the sidebar. */
export function rememberMachine(m: Machine | null): void {
  write(MACHINE_KEY, m && JSON.stringify({ id: m.id, name: m.name }));
  // Shown from the argument, not read back, so the sidebar still follows the
  // picker on this page when storage is refused.
  showMachine(m);
}

const root = document.documentElement;
const byId = (id: string): HTMLElement | null => document.getElementById(id);

function showMachine(m: Machine | null): void {
  const name = byId('nav-machine-name');
  const action = byId('nav-machine-action');
  // textContent, because the stored name is whatever is in storage.
  if (name) name.textContent = m?.name ?? 'Not chosen yet';
  if (action) action.textContent = m ? 'Change' : 'Choose';
  labelRail();
}

/** Tooltips while the sidebar is icons only, for people who cannot guess them. */
function labelRail(): void {
  const collapsed = root.classList.contains('nav-collapsed');
  for (const a of Array.from(document.querySelectorAll<HTMLElement>('.nav-link, .nav-machine-link'))) {
    const text = a.classList.contains('nav-link')
      ? a.textContent
      : `Your machine: ${byId('nav-machine-name')?.textContent}`;
    if (collapsed && text) a.title = text;
    else a.removeAttribute('title');
  }
}

function setUpCollapse(): void {
  const button = byId('nav-collapse');
  if (!button) return;
  const reflect = () => {
    const collapsed = root.classList.contains('nav-collapsed');
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    labelRail();
  };
  button.addEventListener('click', () => {
    write(SIDEBAR_KEY, root.classList.toggle('nav-collapsed') ? 'collapsed' : 'open');
    reflect();
  });
  reflect();
  // A page restored by Back keeps the state it was left in.
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    root.classList.toggle('nav-collapsed', read(SIDEBAR_KEY) === 'collapsed');
    reflect();
  });
}

/**
 * Run when the stored machine may have changed somewhere else: in another tab,
 * or on a later page before the browser restored this one from its Back cache,
 * which brings a page back exactly as it was left.
 */
export function onMachineChanged(run: () => void): void {
  addEventListener('storage', (e) => {
    if (e.key === MACHINE_KEY || e.key === null) run();
  });
  addEventListener('pageshow', (e) => {
    if (e.persisted) run();
  });
}

/**
 * On a short window the Guide's list is longer than the sidebar, and the page
 * you are on can start out of view. Sets scrollTop rather than calling
 * scrollIntoView, which would move the page as well.
 */
function showCurrentPage(): void {
  const bar = byId('sidebar');
  const link = bar?.querySelector<HTMLElement>('.nav-tree [aria-current="page"]');
  if (!bar || !link) return;
  const below = link.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom;
  if (below > 0) bar.scrollTop += below + bar.clientHeight / 3;
}

function setUpDrawer(): void {
  const opener = byId('nav-open');
  const closer = byId('nav-close');
  if (!opener || !closer) return;
  // Everything behind the drawer goes inert, which keeps both the keyboard and
  // a screen reader inside it without a hand-written focus trap.
  const behind = Array.from(document.querySelectorAll<HTMLElement>('.wrap, .topbar, .skip-link'));
  const isOpen = () => root.classList.contains('nav-open');

  const set = (open: boolean, returnFocus = true) => {
    if (open === isOpen()) return;
    root.classList.toggle('nav-open', open);
    opener.setAttribute('aria-expanded', String(open));
    for (const el of behind) el.inert = open;
    if (open) closer.focus();
    else if (returnFocus) opener.focus();
  };

  opener.addEventListener('click', () => set(true));
  closer.addEventListener('click', () => set(false));
  byId('nav-backdrop')?.addEventListener('click', () => set(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) set(false);
  });
  // Turning a tablet can cross the breakpoint with the drawer open, which
  // would leave a desktop page inert. Same for a page restored by "back".
  matchMedia('(min-width: 800px)').addEventListener('change', (e) => {
    if (e.matches) set(false, false);
  });
  addEventListener('pagehide', () => set(false, false));

  // On the front page "Change" points at a control on this same page. Going to
  // a fragment scrolls to a select but does not focus it.
  byId('nav-machine-link')?.addEventListener('click', (e) => {
    const picker = byId('device');
    if (!picker || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    set(false, false);
    picker.scrollIntoView({ block: 'center' });
    picker.focus();
  });
}

showMachine(rememberedMachine());
setUpCollapse();
setUpDrawer();
if (location.hash === '#device') byId('device')?.focus();
onMachineChanged(() => showMachine(rememberedMachine()));
showCurrentPage();
