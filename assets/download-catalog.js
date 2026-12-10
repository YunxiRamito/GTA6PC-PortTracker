(() => {
  'use strict';

  const catalog = document.querySelector('[data-download-catalog]');
  if (!catalog) return;

  const i18n = window.SiteI18n;
  i18n?.apply();
  const t = (key, fallback) => i18n?.t(`pages.downloadCatalog.${key}`, fallback) ?? fallback;
  const locale = i18n?.locale || document.documentElement.lang || undefined;
  const countFormat = new Intl.NumberFormat(locale);
  const sizeFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;
  const attachment = /^https?:\/\/[^/?#@\\\s]+(\/[^?#\\\s]*)$/i;
  const heading = document.getElementById('downloadCatalogTitle');
  const status = document.getElementById('downloadCatalogStatus');
  const retry = document.getElementById('downloadCatalogRetry');
  const list = document.getElementById('downloadCatalogList');
  const template = document.getElementById('downloadCatalogRow');
  const messages = {
    loading: t('loading', '正在读取文件列表…'),
    ready: t('ready', '文件列表已加载。'),
    empty: t('empty', '暂无可下载的文件。'),
    unavailable: t('unavailable', '暂时无法读取文件列表。'),
  };

  function readTime(value) {
    if (typeof value !== 'string' || !timestamp.test(value)) return NaN;
    // Date.parse can roll February 30 into March rather than rejecting it.
    const day = new Date(`${value.slice(0, 10)}T00:00:00Z`).getUTCDate();
    return day === Number(value.slice(8, 10)) ? Date.parse(value) : NaN;
  }

  function readFile(file) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) throw new Error('Invalid file record');
    const { id, name, size, createdAt, downloadCount, url } = file;
    const uploadedAt = readTime(createdAt);
    if (typeof id !== 'string' || !uuid.test(id) ||
        typeof name !== 'string' || name.length > 255 || ['', '.', '..'].includes(name.trim()) ||
        /[\\/\x00-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(name) ||
        !Number.isSafeInteger(size) || size < 0 || !Number.isFinite(uploadedAt) ||
        !Number.isSafeInteger(downloadCount) || downloadCount < 0 || typeof url !== 'string') {
      throw new Error('Invalid file metadata');
    }
    // The API chooses the origin. Check the raw path too, before URL normalization.
    const path = `/downloads/${id}`;
    if (attachment.exec(url)?.[1] !== path || new URL(url).pathname !== path) {
      throw new Error('Invalid attachment URL');
    }
    return { id, name, size, uploadedAt, downloadCount, url };
  }

  function formatSize(bytes) {
    let unit = 0;
    while (bytes >= 1024) {
      bytes /= 1024;
      unit++;
    }
    return `${sizeFormat.format(bytes)}\u00a0${units[unit]}`;
  }

  function renderRow(file) {
    const row = template.content.firstElementChild.cloneNode(true);
    i18n?.apply(row);
    row.dataset.downloadId = file.id;
    const name = row.querySelector('.download-catalog-name');
    name.id = `download-name-${file.id}`;
    name.textContent = file.name;
    row.querySelector('.download-catalog-size').textContent = formatSize(file.size);
    row.querySelector('.download-catalog-count').textContent = countFormat.format(file.downloadCount);
    const time = row.querySelector('time');
    time.dateTime = new Date(file.uploadedAt).toISOString();
    time.textContent = dateFormat.format(file.uploadedAt);
    const link = row.querySelector('.download-catalog-link');
    const label = link.querySelector('span');
    label.id = `download-action-${file.id}`;
    link.setAttribute('aria-labelledby', `${label.id} ${name.id}`);
    link.href = file.url;
    return row;
  }

  function setState(state, retrying = false) {
    const loading = state === 'loading';
    const showRetry = state === 'unavailable' || retrying;
    if (!showRetry && document.activeElement === retry) heading.focus({ preventScroll: true });
    retry.inert = retry.hidden = !showRetry;
    if (loading && showRetry) retry.setAttribute('aria-disabled', 'true');
    else retry.removeAttribute('aria-disabled');
    list.inert = list.hidden = state !== 'ready';
    list.setAttribute('aria-busy', String(loading));
    catalog.dataset.state = state;
    status.classList.toggle('sr-only', state === 'ready');
    status.textContent = messages[state];
  }

  async function load() {
    if (catalog.dataset.state === 'loading') return;
    setState('loading', !retry.hidden);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/GTA6PC-PortTracker/api/downloads', {
        mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: controller.signal,
      });
      if (!response.ok) throw new Error('Download list unavailable');
      const { files } = await response.json();
      if (!Array.isArray(files)) throw new Error('Invalid download list');
      const rows = document.createDocumentFragment();
      const seen = new Set();
      for (const record of files) {
        const file = readFile(record);
        const id = file.id.toLowerCase();
        if (seen.has(id)) throw new Error('Duplicate file ID');
        seen.add(id);
        rows.append(renderRow(file));
      }
      list.replaceChildren(rows);
      setState(files.length ? 'ready' : 'empty');
    } catch {
      setState('unavailable');
    } finally {
      clearTimeout(timeout);
    }
  }

  retry.addEventListener('click', () => void load());
  void load();
})();
