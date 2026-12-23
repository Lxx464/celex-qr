// The design system chooses its colors through data-theme. Runs before the first paint.
const light = matchMedia('(prefers-color-scheme: light)');
const apply = () => { document.body.dataset.theme = light.matches ? 'light' : 'dark'; };
light.addEventListener('change', apply);
apply();
