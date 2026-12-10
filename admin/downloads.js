// The download library stores the original file bytes; the client never reads or renders them.
(async () => {
  'use strict';

  const shell = window.AdminShell;
  const account = window.AdminAccount;
  const locale = window.AdminDownloadsI18n;
  const byId = name => document.getElementById(`downloads-${name}`);
  const view = byId('view');
  if (!view || !shell || !account || !locale) return;
  await Promise.all([account.ready, locale.ready]);
  if (!account.canEdit) return;

  const { t } = locale;
  const endpoint = '/api/admin/downloads';
  const fileId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  const errorCodes = new Set(['invalid_name', 'file_too_large', 'file_not_found', 'downloads_unavailable',
    'upload_in_progress', 'invalid_upload', 'invalid_listing']);
  const number = new Intl.NumberFormat(locale.locale, { maximumFractionDigits: 1 });
  const date = new Intl.DateTimeFormat(locale.locale, { dateStyle: 'medium', timeStyle: 'short' });
  const percent = new Intl.NumberFormat(locale.locale, { style: 'percent' });
  const picker = byId('file');
  const choose = byId('choose');
  const submit = byId('upload');
  const progress = byId('progress');
  const progressArea = byId('progress-area');
  const uploadStatus = byId('upload-status');
  const list = byId('list');
  const listStatus = byId('list-status');
  const listTitle = byId('list-title');
  const catalogCount = byId('catalog-count');
  const catalogLink = byId('catalog-link');
  const publicOrigin = httpUrl(document.querySelector('meta[name="port-tracker-public-origin"]')?.content)?.origin;
  const refresh = byId('refresh');
  const empty = byId('empty');
  const template = byId('row-template');
  const deleteDialog = byId('delete-dialog');
  const deleteCancel = byId('delete-cancel');
  const deleteConfirm = byId('delete-confirm');
  const deleteStatus = byId('delete-status');
  const copyDialog = byId('copy-dialog');
  const copyInput = byId('link');
  const rows = new Map();
  let maxFileBytes = 50 * 1024 * 1024;
  let hasList = false;
  let operation = '';
  let deleteTarget = null;
  let copyAttempt = 0;

  const isActive = () => shell.current?.view === view.id;
  const selected = () => picker.files?.[0];
  const listingBlocked = () => !isActive() || operation || deleteDialog.open || copyDialog.open;

  function localize(root) {
    for (const node of root.querySelectorAll('[data-downloads-text]')) node.textContent = t(node.dataset.downloadsText);
    for (const node of root.querySelectorAll('[data-downloads-title]')) node.title = t(node.dataset.downloadsTitle);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return t('bytes', { value: number.format(bytes) });
    const mib = bytes >= 1024 * 1024;
    return t('scaledSize', { value: number.format(bytes / (mib ? 1024 * 1024 : 1024)), unit: mib ? 'MiB' : 'KiB' });
  }

  function setStatus(node, message = '', tone = 'neutral') {
    node.dataset.tone = tone;
    node.textContent = message;
  }

  function failure(status, data) {
    return Object.assign(new Error(`HTTP ${status}`), { status, code: data?.code });
  }

  function detail(error, { upload = false } = {}) {
    if (errorCodes.has(error.code)) return t(error.code, { size: formatBytes(maxFileBytes) });
    if (error.code === 'unexpected') return t('unexpected');
    if (error.status === 401) return t('unauthorized');
    if (error.status === 403) return t('forbidden');
    if (upload && error.status === 413) return t('upload_rejected');
    if (error.status === 429) return t('rateLimited');
    if (error.status >= 500) return t('serverError');
    return error.status ? t('requestError', { status: error.status }) : t('network');
  }

  const unexpected = () => Object.assign(new Error('Invalid download library response'), { code: 'unexpected' });

  function httpUrl(value) {
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch { return null; }
  }

  function readFile(data) {
    if (typeof data?.id !== 'string' || !fileId.test(data.id) || typeof data.name !== 'string' ||
      !Number.isSafeInteger(data.size) || data.size < 0 || typeof data.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(data.createdAt)) || typeof data.url !== 'string') throw unexpected();
    const url = httpUrl(data.url);
    if (!url) throw unexpected();
    const { downloadCount, listed } = data;
    return { ...data, url: url.href, listed: listed === true,
      downloadCount: Number.isSafeInteger(downloadCount) && downloadCount >= 0 ? downloadCount : 0 };
  }

  async function request(url, method, expectedStatus, payload) {
    const headers = { Accept: 'application/json' };
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers, body: JSON.stringify(payload), signal: AbortSignal.timeout?.(20000),
    });
    if (response.status === 204 && expectedStatus === 204) return;
    const data = await response.json().catch(() => null);
    if (!response.ok) throw failure(response.status, data);
    if (response.status !== expectedStatus) throw unexpected();
    return data;
  }

  const disable = (node, disabled) => node.setAttribute('aria-disabled', String(disabled));

  function setOperation(next) {
    operation = next;
    disable(choose, next === 'upload');
    disable(submit, Boolean(next));
    disable(refresh, Boolean(next));
    disable(deleteCancel, next === 'delete');
    disable(deleteConfirm, next === 'delete');
    for (const { row, checkbox } of rows.values()) {
      disable(row.querySelector('.downloads-delete'), Boolean(next));
      disable(checkbox, Boolean(next));
    }
    list.setAttribute('aria-busy', String(next === 'load'));
  }

  function showSelection(check = false) {
    const file = selected();
    const size = byId('selection-size');
    const tooLarge = Boolean(file && file.size > maxFileBytes);
    byId('selection-name').textContent = file ? file.name : t('noSelection');
    size.textContent = file ? formatBytes(file.size) : '';
    size.hidden = !file;
    submit.disabled = !file || tooLarge;
    if (check) setStatus(uploadStatus, tooLarge ? t('file_too_large', { size: formatBytes(maxFileBytes) }) : '', tooLarge ? 'error' : 'neutral');
  }

  function syncList() {
    list.hidden = rows.size === 0;
    empty.hidden = !hasList || rows.size !== 0;
    syncCatalogCount();
  }

  function syncCatalogCount() {
    let listed = 0;
    for (const { file } of rows.values()) if (file.listed) listed += 1;
    catalogCount.textContent = t('catalogCount', { listed: number.format(listed), total: number.format(rows.size) });
    catalogCount.hidden = !hasList && rows.size === 0;
  }

  function updateCatalogLink(fileUrl) {
    // The mirror rewrites the page's public origin, not the raw download URLs.
    const origin = publicOrigin || httpUrl(fileUrl)?.origin;
    if (!origin) return;
    catalogLink.href = new URL('/download/', origin).href;
    catalogLink.hidden = false;
  }

  function updateDownloadCount({ countLabel, file }) {
    countLabel.textContent = t('downloadCount', { value: number.format(file.downloadCount) });
  }

  function createRow(file) {
    const row = template.content.firstElementChild.cloneNode(true);
    localize(row);
    const name = row.querySelector('.downloads-file-name');
    name.textContent = file.name;
    name.id = `downloads-name-${file.id}`;
    row.querySelector('.downloads-file-size').textContent = formatBytes(file.size);
    const time = row.querySelector('time');
    time.dateTime = file.createdAt;
    time.textContent = date.format(new Date(file.createdAt));
    const copy = row.querySelector('.downloads-copy');
    const download = row.querySelector('.downloads-download');
    const remove = row.querySelector('.downloads-delete');
    const checkbox = row.querySelector('.downloads-listed');
    const entry = { row, file, checkbox, countLabel: row.querySelector('.downloads-file-count'), pendingListing: null };
    for (const control of [copy, download, remove]) control.setAttribute('aria-describedby', name.id);
    checkbox.setAttribute('aria-describedby', `${name.id} downloads-listing-hint`);
    checkbox.checked = file.listed;
    // aria-disabled keeps keyboard focus in place; cancel native activation while busy.
    checkbox.addEventListener('click', event => { if (listingBlocked()) event.preventDefault(); });
    checkbox.addEventListener('change', () => void changeListing(entry));
    updateDownloadCount(entry);
    copy.addEventListener('click', () => void copyLink(file));
    download.href = file.url;
    remove.addEventListener('click', () => confirmDelete(file));
    rows.set(file.id, entry);
    return row;
  }

  async function changeListing(entry) {
    const { file, checkbox } = entry;
    const listed = checkbox.checked;
    if (listingBlocked() || rows.get(file.id) !== entry) {
      checkbox.checked = entry.pendingListing ?? file.listed;
      return;
    }
    if (listed === file.listed) return;

    entry.pendingListing = listed;
    copyAttempt += 1;
    setOperation('listing');
    checkbox.setAttribute('aria-busy', 'true');
    setStatus(listStatus, t('listingSaving'));
    try {
      const data = await request(`${endpoint}/${file.id}`, 'PATCH', 200, { listed });
      const saved = readFile(data?.file);
      if (saved.id !== file.id || data.file.listed !== listed) throw unexpected();
      file.listed = saved.listed;
      file.downloadCount = saved.downloadCount;
      updateDownloadCount(entry);
      syncCatalogCount();
      setStatus(listStatus, t(file.listed ? 'listingShown' : 'listingHidden'), 'success');
    } catch (error) {
      setStatus(listStatus, t('listingFailed', { detail: detail(error) }), 'error');
    } finally {
      checkbox.checked = file.listed;
      checkbox.removeAttribute('aria-busy');
      entry.pendingListing = null;
      setOperation('');
    }
  }

  async function loadList(manual = false) {
    if (operation) return;
    setOperation('load');
    setStatus(listStatus, t('loading'));
    try {
      const data = await request(endpoint, 'GET', 200);
      const limit = data?.limits?.maxFileBytes;
      if (!Array.isArray(data?.files) || !Number.isSafeInteger(limit) || limit <= 0) throw unexpected();
      const files = data.files.map(readFile);
      if (new Set(files.map(file => file.id)).size !== files.length) throw unexpected();
      if (list.contains(document.activeElement)) listTitle.focus({ preventScroll: true });
      rows.clear();
      const items = document.createDocumentFragment();
      for (const file of files) items.append(createRow(file));
      list.replaceChildren(items);
      hasList = true;
      syncList();
      if (files.length) updateCatalogLink(files[0].url);
      const changedLimit = maxFileBytes !== limit;
      maxFileBytes = limit;
      byId('limit').textContent = t('limit', { size: formatBytes(maxFileBytes) });
      if (changedLimit && selected()) showSelection(true);
      setStatus(listStatus, manual ? t('refreshed') : '', 'success');
    } catch (error) {
      setStatus(listStatus, t('loadFailed', { detail: detail(error) }), 'error');
    } finally {
      setOperation('');
    }
  }

  function updateProgress(value) {
    if (value === null) progress.removeAttribute('value');
    else progress.value = value;
    byId('percent').textContent = value === null ? '' : percent.format(value / 100);
  }

  function transfer(file) {
    let name;
    try { name = encodeURIComponent(file.name); }
    catch { return Promise.reject(failure(400, { code: 'invalid_name' })); }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.upload.addEventListener('progress', event => {
        updateProgress(event.lengthComputable && event.total > 0 ? Math.floor(100 * event.loaded / event.total) : null);
      });
      xhr.upload.addEventListener('load', () => {
        updateProgress(100);
        setStatus(uploadStatus, t('saving'));
      });
      xhr.addEventListener('load', () => {
        if (xhr.status === 201) resolve(xhr.response);
        else if (xhr.status >= 200 && xhr.status < 300) reject(unexpected());
        else reject(failure(xhr.status, xhr.response));
      });
      for (const type of ['error', 'abort', 'timeout']) xhr.addEventListener(type, () => reject(failure(0)));
      xhr.open('POST', `${endpoint}?name=${name}`);
      xhr.responseType = 'json';
      xhr.timeout = 5 * 60_000;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.send(file);
    });
  }

  async function upload(event) {
    event.preventDefault();
    const file = selected();
    if (!isActive() || !file || operation || file.size > maxFileBytes) return;
    setOperation('upload');
    progressArea.hidden = false;
    updateProgress(0);
    setStatus(uploadStatus, t('uploading'));
    try {
      const saved = readFile((await transfer(file))?.file);
      rows.get(saved.id)?.row.remove();
      const row = createRow(saved);
      list.prepend(row);
      syncList();
      updateCatalogLink(saved.url);
      setStatus(uploadStatus, t('uploaded'), 'success');
      if (isActive() && document.activeElement === submit) row.querySelector('.downloads-copy').focus();
      picker.value = '';
      showSelection();
    } catch (error) {
      setStatus(uploadStatus, t('uploadFailed', { detail: detail(error, { upload: true }) }), 'error');
    } finally {
      progressArea.hidden = true;
      setOperation('');
    }
  }

  function selectCopyLink() {
    copyInput.focus();
    copyInput.select();
    copyInput.setSelectionRange(0, copyInput.value.length);
  }

  async function copyLink(file) {
    const attempt = ++copyAttempt;
    try {
      await window.navigator.clipboard.writeText(file.url);
      if (isActive() && attempt === copyAttempt) setStatus(listStatus, t('copied'), 'success');
    } catch {
      if (!isActive() || attempt !== copyAttempt || !rows.has(file.id) || deleteDialog.open || copyDialog.open) return;
      copyInput.value = file.url;
      copyDialog.showModal();
      selectCopyLink();
    }
  }

  function confirmDelete(file) {
    if (!isActive() || operation || deleteDialog.open || copyDialog.open) return;
    deleteTarget = file;
    byId('delete-name').textContent = file.name;
    setStatus(deleteStatus);
    deleteDialog.showModal();
  }

  async function removeRow(file) {
    const row = rows.get(file.id)?.row;
    const wasOpen = deleteDialog.open;
    if (wasOpen) deleteDialog.close();
    if (!row) return;
    if (isActive() && (wasOpen || row.contains(document.activeElement))) {
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      (neighbor?.querySelector('.downloads-copy') || listTitle).focus({ preventScroll: true });
    }
    rows.delete(file.id);
    row.inert = true;
    if (isActive() && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      row.classList.add('is-leaving');
      const exit = row.getAnimations?.().find(animation => animation.animationName === 'depart');
      await exit?.finished.catch(() => {});
    }
    row.remove();
    syncList();
  }

  async function deleteFile() {
    const file = deleteTarget;
    if (!file || operation || !deleteDialog.open || !isActive()) return;
    setOperation('delete');
    setStatus(deleteStatus, t('deleting'));
    try {
      await request(`${endpoint}/${file.id}`, 'DELETE', 204);
      await removeRow(file);
      setStatus(listStatus, t('deleted'), 'success');
    } catch (error) {
      if (error.status === 404 && error.code === 'file_not_found') {
        await removeRow(file);
        setStatus(listStatus, t('file_not_found'), 'notice');
      } else {
        setStatus(deleteDialog.open ? deleteStatus : listStatus, t('deleteFailed', { detail: detail(error) }), 'error');
      }
    } finally {
      if (!deleteDialog.open) deleteTarget = null;
      setOperation('');
    }
  }

  view.lang = locale.locale;
  localize(view);
  updateCatalogLink();
  byId('limit').textContent = t('limit', { size: formatBytes(maxFileBytes) });
  showSelection();
  choose.disabled = false;
  refresh.disabled = false;
  choose.addEventListener('click', () => { if (operation !== 'upload') picker.click(); });
  picker.addEventListener('change', () => showSelection(true));
  byId('upload-form').addEventListener('submit', upload);
  refresh.addEventListener('click', () => void loadList(true));
  deleteConfirm.addEventListener('click', deleteFile);
  deleteCancel.addEventListener('click', () => { if (operation !== 'delete') deleteDialog.close(); });
  deleteDialog.addEventListener('cancel', event => { if (operation === 'delete') event.preventDefault(); });
  deleteDialog.addEventListener('close', () => { if (!deleteDialog.open) deleteTarget = null; });
  byId('copy-select').addEventListener('click', selectCopyLink);
  byId('copy-close').addEventListener('click', () => copyDialog.close());
  shell.register('downloads', {
    enter() { void loadList(); },
    leave() {
      copyAttempt += 1;
      if (copyDialog.open) copyDialog.close();
      if (deleteDialog.open) deleteDialog.close();
    },
  });
})();
