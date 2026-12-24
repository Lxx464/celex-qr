// The dialog with print templates. Loaded only when it is opened, because the letter shapes are large.
import { $, t } from './common.mjs';
import { codeWidth, drawTemplate, toPdf, toSvg, unprintable } from './print.mjs';

const dialog = $('#print');
const form = dialog.querySelector('form');
const value = (name) => form.elements[name].value;
let source;

const shapes = () => drawTemplate(value('template'), { ...source(), headline: value('headline'), secondLine: value('secondLine'), fold: t('tentFold') });
function preview() {
  const size = codeWidth(value('template'), source().link);
  $('#print-hint').textContent = t(value('template') + 'Hint', { size, distance: size });
  const missing = unprintable(value('headline') + value('secondLine'));
  $('#print-error').textContent = missing.length ? t('notPrintable', { characters: missing.join(' ') }) : '';
  form.querySelector('[type=submit]').disabled = missing.length > 0;
  const svg = new DOMParser().parseFromString(toSvg(shapes()), 'image/svg+xml').documentElement;
  $('#print-preview').replaceChildren(document.importNode(svg, true));
}
form.addEventListener('input', preview);
$('#close-print').addEventListener('click', () => dialog.close());

/** `getSource` returns link, shape and color, `download` receives the finished file. */
export function openPrint(getSource, download) {
  source = getSource;
  form.onsubmit = (event) => {
    event.preventDefault();
    download(new Blob([toPdf(shapes())], { type: 'application/pdf' }), t(value('template')));
  };
  preview();
  dialog.showModal();
}
