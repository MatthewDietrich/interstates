// On narrow screens the sidebar is a sheet over the bottom of the map, dragged
// by its handle between three heights:
//   peek  the search box, and the selected route's name and ends
//   half  the highway list, or with a route selected, its details
//   full  nearly the whole screen: the list and the details
// The stylesheet lays out each one from <aside data-sheet="half">. On wider
// screens it is an ordinary sidebar and none of this applies.
const narrow = matchMedia('(max-width: 640px)');

// Map left showing above the full sheet (px).
const FULL_GAP = 56;
// A flick faster than this (px/ms) moves on to the next height.
const FLICK = 0.5;

export function createSheet({ onResize }) {
  const aside = document.querySelector('aside');
  const handle = document.querySelector('#sheet-handle');
  const search = document.querySelector('#search');
  let state = 'half';
  let height = 0;

  const heights = () => ({
    peek: peekHeight(),
    half: Math.round(innerHeight * 0.5),
    full: innerHeight - FULL_GAP,
  });

  // The peek height fits its content, which depends on the selection.
  function peekHeight() {
    const { sheet } = aside.dataset;
    aside.dataset.sheet = 'peek';
    aside.style.height = 'auto';
    const fit = aside.offsetHeight;
    aside.dataset.sheet = sheet;
    aside.style.height = `${height}px`;
    return fit;
  }

  function setHeight(px) {
    height = Math.round(px);
    aside.style.height = `${height}px`;
    document.documentElement.style.setProperty('--sheet-height', `${height}px`);
  }

  // Moves to one of the three heights. The map is told how much of it the
  // sheet covers, so it can keep what it shows in the part left visible.
  function snap(to) {
    if (!narrow.matches) return;
    state = to;
    aside.dataset.sheet = to;
    // Below full, the search is done with: put a phone's keyboard away.
    if (to !== 'full' && document.activeElement === search) search.blur();
    setHeight(heights()[to]);
    handle.setAttribute('aria-label', to === 'peek' ? 'Show the highway list' : 'Hide the highway list');
    handle.setAttribute('aria-expanded', String(to !== 'peek'));
    // Beneath the full sheet the map is barely seen: keep its view as at half.
    onResize(Math.min(height, heights().half));
    showSelected();
  }

  // The list may have been hidden when its route was picked, so it scrolls
  // to it on showing. Only the list scrolls: scrollIntoView could also scroll
  // the sheet itself while its height is changing, out of reach.
  function showSelected() {
    const list = document.querySelector('#highways');
    const button = list.querySelector('[aria-pressed="true"]');
    if (!button || !list.offsetHeight) return;
    list.scrollTop += button.getBoundingClientRect().top - list.getBoundingClientRect().top - 8;
  }

  // Dragging the handle or the header. The sheet lays out as full while it
  // moves, so whatever comes into view is there.
  let drag = null;
  // A drag that ends on the handle also clicks it: that click is not a tap.
  let dragged = false;
  function startDrag(event) {
    dragged = false;
    // The search box and list options take taps of their own.
    if (!narrow.matches || event.target.closest('input, select') || event.button > 0) return;
    drag = { startY: event.clientY, startHeight: height, lastY: event.clientY, lastTime: event.timeStamp, speed: 0, moved: false };
    aside.classList.add('dragging');
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event) {
    if (!drag) return;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dy) > 4 && !drag.moved) {
      drag.moved = true;
      aside.dataset.sheet = 'full';
    }
    if (!drag.moved) return;
    const { peek, full } = heights();
    setHeight(Math.min(full, Math.max(peek, drag.startHeight - dy)));
    const dt = event.timeStamp - drag.lastTime;
    if (dt > 0) drag.speed = (drag.lastY - event.clientY) / dt;
    drag.lastY = event.clientY;
    drag.lastTime = event.timeStamp;
  }
  function endDrag() {
    if (!drag) return;
    const { moved, speed } = drag;
    drag = null;
    aside.classList.remove('dragging');
    // A tap on the handle opens and closes the sheet.
    if (!moved) return;
    dragged = true;
    const order = ['peek', 'half', 'full'];
    const all = heights();
    let to;
    if (speed > FLICK) {
      // A flick goes on to the next height past where it was let go.
      to = order.find((name) => all[name] > height) ?? 'full';
    } else if (speed < -FLICK) {
      to = order.findLast((name) => all[name] < height) ?? 'peek';
    } else {
      to = order.reduce((best, name) => (Math.abs(all[name] - height) < Math.abs(all[best] - height) ? name : best));
    }
    snap(to);
  }

  for (const target of [handle, aside.querySelector('header')]) {
    target.addEventListener('pointerdown', startDrag);
    target.addEventListener('pointermove', moveDrag);
    target.addEventListener('pointerup', endDrag);
    target.addEventListener('pointercancel', endDrag);
  }
  handle.addEventListener('click', () => {
    if (!dragged) snap(state === 'peek' ? 'half' : 'peek');
  });
  search.addEventListener('focus', () => snap('full'));

  // Into and out of the narrow layout, and on rotating a phone.
  function layout() {
    if (narrow.matches) {
      snap(state);
    } else {
      delete aside.dataset.sheet;
      aside.style.height = '';
      document.documentElement.style.removeProperty('--sheet-height');
      onResize(0);
    }
  }
  narrow.addEventListener('change', layout);
  addEventListener('resize', () => narrow.matches && snap(state));
  layout();

  return {
    snap,
    // Whether a route is selected, which changes what each height shows.
    setSelected(selected) {
      aside.toggleAttribute('data-selected', selected);
      if (narrow.matches) snap(state);
    },
  };
}
