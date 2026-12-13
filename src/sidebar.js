export function createSidebar(highways, { onSelect, onReset }) {
  const list = document.querySelector('#highways');
  const search = document.querySelector('#search');

  const buttons = new Map();
  for (const { id, label } of highways) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => onSelect(id));
    item.append(button);
    list.append(item);
    buttons.set(id, { button, label });
  }

  // "I-405 (OR)" becomes "405or", so "405", "i 405" and "405 or" all match it.
  const normalize = (text) =>
    text.toLowerCase().replace(/^interstate|[\s\-–()]/g, '').replace(/^i(?=\d|$)/, '');

  function filter() {
    const query = normalize(search.value);
    for (const { button, label } of buttons.values()) {
      button.parentElement.hidden = !normalize(label).startsWith(query);
    }
  }

  search.addEventListener('input', filter);
  document.querySelector('#reset').addEventListener('click', () => {
    search.value = '';
    filter();
    onReset();
  });

  return {
    setSelected(route) {
      for (const [id, { button }] of buttons) button.setAttribute('aria-pressed', String(id === route));
      buttons.get(route)?.button.scrollIntoView({ block: 'nearest' });
    },
  };
}
