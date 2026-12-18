// The selection is kept in the URL hash, so it can be bookmarked, shared and
// stepped through with the browser's back and forward buttons:
//
//   #I-90                    a route
//   #I-76-OH-PA-NJ           a route that shares its number, "I-76 (OH–PA–NJ)"
//   #I-90/junction/I-94      where it meets another route, ".2" for the second time
//   #I-90/metro/16980        a metro area it passes through, by Census code
//   #I-90/landmark/Q1234     a landmark it passes, by Wikidata id

// "I-35E (MN)" becomes "I-35E-MN", and "I-76 (OH–PA–NJ)" becomes "I-76-OH-PA-NJ".
const slug = (id) => id.replace(/[\s–()]+/g, '-').replace(/-+$/, '');

export function createUrlState(highways) {
  // Matched without regard to case, and by full id too, in case someone types one.
  const routes = new Map();
  for (const { id } of highways) {
    routes.set(id.toLowerCase(), id);
    routes.set(slug(id).toLowerCase(), id);
  }

  return {
    // The selection the current URL names. Unknown parts are dropped.
    read() {
      let text = location.hash.slice(1);
      try {
        text = decodeURIComponent(text);
      } catch {
        // A malformed escape: match the text as it is.
      }
      const [route, kind, id] = text.split('/');
      return {
        route: routes.get(route.toLowerCase()) ?? null,
        junction: kind === 'junction' ? id : null,
        metro: kind === 'metro' ? id : null,
        landmark: kind === 'landmark' ? id : null,
      };
    },

    // The hash for a selection, or '' for none.
    format({ route, junction, metro, landmark }) {
      if (!route) return '';
      const place = junction
        ? `/junction/${junction}`
        : metro
          ? `/metro/${metro}`
          : landmark
            ? `/landmark/${landmark}`
            : '';
      return `#${slug(route)}${place}`;
    },
  };
}
