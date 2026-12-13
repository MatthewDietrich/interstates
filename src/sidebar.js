export function createSidebar(highways, { onSelect, onReset }) {
  const list = document.querySelector('#highways');
  const search = document.querySelector('#search');

  const buttons = new Map();
  for (const { name } of highways) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => onSelect(name));
    item.append(button);
    list.append(item);
    buttons.set(name, button);
  }

  const normalize = (text) => text.toLowerCase().replace(/^interstate|[\s-]/g, '').replace(/^i(?=\d|$)/, '');

  function filter() {
    const query = normalize(search.value);
    for (const [name, button] of buttons) {
      button.parentElement.hidden = !normalize(name).startsWith(query);
    }
  }

  search.addEventListener('input', filter);
  document.querySelector('#reset').addEventListener('click', () => {
    search.value = '';
    filter();
    onReset();
  });

  return {
    setSelected(name) {
      for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === name));
      buttons.get(name)?.scrollIntoView({ block: 'nearest' });
    },
  };
}
