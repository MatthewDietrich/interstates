// The panel under the highway list that describes the selected route.
const formatPopulation = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3).toLocaleString()}K`;

export function createDetails() {
  const panel = document.querySelector('#details');
  const heading = panel.querySelector('h2');
  const summary = panel.querySelector('.summary');
  const list = panel.querySelector('.metros');

  return {
    show(highway) {
      panel.hidden = !highway;
      if (!highway) return;
      const { label, metros } = highway;
      heading.textContent = label;
      summary.textContent =
        metros.length === 0
          ? 'Passes through no metropolitan areas.'
          : `Passes through ${metros.length} metropolitan area${metros.length === 1 ? '' : 's'}:`;
      list.replaceChildren(
        ...metros.map(({ name, population }) => {
          const item = document.createElement('li');
          const place = document.createElement('span');
          place.textContent = name;
          const size = document.createElement('span');
          size.className = 'population';
          size.textContent = formatPopulation(population);
          size.title = `${population.toLocaleString()} people (2024 estimate)`;
          item.append(place, size);
          return item;
        }),
      );
      panel.scrollTop = 0;
    },
  };
}
