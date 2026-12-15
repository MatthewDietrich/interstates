// The color theme, light or dark: the one picked with the theme button, saved
// in this browser, or else the system setting. It is set on the page as
// <html data-theme="dark">, which the stylesheet's colors follow. A script in
// index.html sets it before the page draws, so it doesn't flash the wrong one.
const KEY = 'theme';
export const CHOICES = ['auto', 'light', 'dark'];

const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set();

// Storage can be unavailable, for example with cookies blocked.
function load() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function save(choice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Not saved: the choice lasts until the page is closed.
  }
}

let current = CHOICES.includes(load()) ? load() : 'auto';

// 'auto', 'light' or 'dark'.
export const themeChoice = () => current;

// The theme shown: 'light' or 'dark'.
export const theme = () => (current === 'auto' ? (system.matches ? 'dark' : 'light') : current);

export function setThemeChoice(choice) {
  current = choice;
  save(choice);
  apply();
}

// Calls `listener(theme, choice)` whenever either changes.
export function onThemeChange(listener) {
  listeners.add(listener);
}

let shown = null;
function apply() {
  const next = theme();
  document.documentElement.dataset.theme = next;
  const changed = next !== shown;
  shown = next;
  for (const listener of listeners) listener(next, current, changed);
}

system.addEventListener('change', apply);
// A choice made in another tab of the app.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY) return;
  current = CHOICES.includes(event.newValue) ? event.newValue : 'auto';
  apply();
});
apply();
