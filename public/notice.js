import { $, api, enableCopyButtons, t } from './common.mjs';

enableCopyButtons();
$('#report')?.addEventListener('click', async () => {
  $('#report').hidden = true;
  try {
    await api('POST', '/api/report', { body: { slug: $('#report').dataset.slug } });
    $('#report-status').textContent = t('reportSent');
  } catch (error) {
    $('#report').hidden = false;
    $('#report-status').textContent = error.message;
  }
});
