(() => {
  'use strict';

  const SOURCE = 'https://gta6recomp.com/can-i-run';
  const ENDPOINT = '/GTA6PC-PortTracker/api/hardware-check';
  const CACHE_KEY = 'port-tracker:hardware-snapshot:v1';
  const STORAGE_THRESHOLD = 1;
  const SYNC_INTERVAL_MS = 60 * 60 * 1000;
  const REQUEST_TIMEOUT_MS = 10_000;
  const TARGET_NAMES = new Map([
    ['1080p-low', '1080p · 低画质'], ['series-s', 'Xbox Series S 水平'],
    ['1080p-high', '1080p · 高画质'], ['xbox-parity', 'Xbox Series X 水平'],
    ['1440p-high', '1440p · 高画质'], ['4k-ultra', '4K · 极高画质'],
  ]);
  const STORAGE_NAMES = new Map([
    ['nvme-500', 'NVMe Gen 4/5 · 可用 500 GB 以上'], ['nvme-350', 'NVMe Gen 3 · 可用 350 GB 以上'],
    ['sata-350', 'SATA SSD · 可用 350 GB 以上'], ['ssd-250', 'SSD · 可用 250 GB'], ['hdd', '机械硬盘（HDD）'],
  ]);
  const mounts = new WeakMap();
  let recentSnapshot;

  const site = window.SiteI18n;
  const t = (key, fallback, values) => site.t(`pages.hardwareCheck.${key}`, fallback, values);
  const formatNumber = new Intl.NumberFormat(site.locale, { maximumFractionDigits: 6 });
  const formatStorage = new Intl.NumberFormat(site.locale, { minimumFractionDigits: 1, maximumFractionDigits: 6 });
  const formatDate = new Intl.DateTimeFormat(site.locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  const formatList = new Intl.ListFormat(site.locale, { style: 'short', type: 'conjunction' });
  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const targetName = item => TARGET_NAMES.has(item.id) ? t(`tier.${item.id}`, TARGET_NAMES.get(item.id)) : item.label;
  const storageName = item => STORAGE_NAMES.has(item.id) ? t(`drive.${item.id}`, STORAGE_NAMES.get(item.id)) : item.label;

  const validText = value => typeof value === 'string' && Boolean(value.trim());
  const nonnegative = value => Number.isFinite(value) && value >= 0;
  const positive = value => nonnegative(value) && value > 0;
  const model = item => validText(item.name) && nonnegative(item.score);
  const profile = item => validText(item.id) && validText(item.label);
  function validTable(rows, cap, validate) {
    return Array.isArray(rows) && rows.length > 0 && rows.length <= cap
      && rows.every(item => item && typeof item === 'object' && validate(item));
  }

  function validateSnapshot(data) {
    if (data?.source !== SOURCE || typeof data.stale !== 'boolean'
      || typeof data.syncedAt !== 'string' || !Number.isFinite(Date.parse(data.syncedAt))
      || !validTable(data.cpus, 512, model)
      || !validTable(data.gpus, 512, item => model(item) && nonnegative(item.vramGb))
      || !validTable(data.targets, 64, item => profile(item) && positive(item.gpuScore)
        && positive(item.cpuScore) && positive(item.ramGb) && positive(item.vramGb))
      || !validTable(data.storage, 64, item => profile(item) && nonnegative(item.score))) return null;
    return data;
  }

  function readSavedSnapshot() {
    try {
      const stored = validateSnapshot(JSON.parse(window.localStorage.getItem(CACHE_KEY)));
      if (stored && (!recentSnapshot || Date.parse(stored.syncedAt) > Date.parse(recentSnapshot.syncedAt))) return stored;
    } catch { /* Browser storage is optional. */ }
    return recentSnapshot;
  }

  function rememberSnapshot(data) {
    recentSnapshot = data;
    try { window.localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* Keep the in-memory copy. */ }
  }

  function writeText(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  function renderOptions(select, items, placeholder, choice = '') {
    const options = placeholder === null ? [] : [new Option(placeholder, '')];
    for (const [value, label] of items) options.push(new Option(label, value));
    select.replaceChildren(...options);
    if (choice) select.value = choice;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }

  function mount({ signal: routeSignal } = {}) {
    const main = document.querySelector('[data-hardware-check]');
    if (!main || routeSignal?.aborted || mounts.has(main)) return;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const find = selector => main.querySelector(selector);
    const targetSelect = find('[data-hc-target]');
    const ramInput = find('[data-hc-ram]');
    const ramError = find('[data-hc-ram-error]');
    const storageSelect = find('[data-hc-storage]');
    const status = find('[data-hc-status]');
    const feed = find('[data-hc-feed]');
    const retry = find('[data-hc-retry]');
    const synced = find('[data-hc-synced]');
    const targetTable = find('[data-hc-targets]');
    const verdict = find('[data-hc-verdict]');
    const verdictTitle = find('[data-hc-verdict-title]');
    const verdictCopy = find('[data-hc-verdict-copy]');
    const partRows = [...main.querySelectorAll('[data-hc-part]')];
    const pickers = ['gpu', 'cpu'].map(kind => ({
      kind, search: find(`[data-hc-search="${kind}"]`), select: find(`[data-hc-model="${kind}"]`),
      info: find(`[data-hc-model-info="${kind}"]`), models: [], matches: 0,
    }));
    let snapshot;
    let request;
    let targetRows = [];

    function leave() {
      request?.abort();
      lifecycle.abort();
      routeSignal?.removeEventListener('abort', leave);
      mounts.delete(main);
    }
    mounts.set(main, leave);
    routeSignal?.addEventListener('abort', leave, { once: true });

    function showFeed(state, text) {
      feed.dataset.state = state;
      status.removeAttribute('data-i18n');
      writeText(status, text);
    }

    function showVerdict(state, title, copy) {
      verdict.dataset.state = state;
      verdictTitle.removeAttribute('data-i18n');
      verdictCopy.removeAttribute('data-i18n');
      writeText(verdictTitle, title);
      writeText(verdictCopy, copy);
    }

    function showModelInfo(picker) {
      if (picker.select.value) {
        picker.info.dataset.state = 'selected';
        writeText(picker.info, t('modelSelected', '已选：{name}', { name: picker.select.value }));
      } else if (!picker.matches) {
        picker.info.dataset.state = 'empty';
        writeText(picker.info, t('noModels', '没有匹配型号。请更换关键词。'));
      } else {
        picker.info.dataset.state = 'count';
        writeText(picker.info, t('matches', '匹配型号：{count} 个', { count: formatNumber.format(picker.matches) }));
      }
    }

    function filterModels(picker) {
      const terms = picker.search.value.trim().split(/\s+/u).map(normalize).filter(Boolean);
      const matches = picker.models.filter(item => terms.every(term => item.searchKey.includes(term)));
      picker.matches = matches.length;
      renderOptions(picker.select, matches.map(item => [item.name, item.name]),
        t('chooseModel', '选择完整型号'), picker.select.value);
      picker.select.disabled = !matches.length;
      showModelInfo(picker);
    }

    function formatForPart(part, value) {
      if (value === null) return '—';
      if (part === 'storage') return formatStorage.format(value);
      const number = formatNumber.format(value);
      return part === 'ram' || part === 'vram' ? `${number}\u00a0GB` : number;
    }

    function updateComparison() {
      if (!snapshot) return;
      const target = snapshot.targets.find(item => item.id === targetSelect.value);
      if (!target) return;
      for (const row of targetRows) {
        row.toggleAttribute('data-current', row.dataset.targetId === target.id);
        if (row.hasAttribute('data-current')) row.cells[0].setAttribute('aria-current', 'true');
        else row.cells[0].removeAttribute('aria-current');
      }

      const gpu = snapshot.gpus.find(item => item.name === pickers[0].select.value);
      const cpu = snapshot.cpus.find(item => item.name === pickers[1].select.value);
      const storage = snapshot.storage.find(item => item.id === storageSelect.value);
      const installedRam = Number(ramInput.value);
      const ramValid = Number.isInteger(installedRam) && installedRam >= 2 && installedRam <= 1024;
      const ramInvalid = !ramValid && (ramInput.value !== '' || ramInput.validity.badInput);
      ramInput.setAttribute('aria-invalid', String(ramInvalid));
      if (ramError) ramError.hidden = !ramInvalid;

      const check = (value, threshold) => ({ value, threshold, ratio: value === null ? null : value / threshold });
      const checks = {
        gpu: check(gpu?.score ?? null, target.gpuScore),
        cpu: check(cpu?.score ?? null, target.cpuScore),
        ram: check(ramValid ? installedRam : null, target.ramGb),
        vram: check(gpu?.vramGb ?? null, target.vramGb),
        storage: check(storage?.score ?? null, STORAGE_THRESHOLD),
      };
      const missing = [gpu, cpu, ramValid, storage].filter(value => !value).length;
      const all = Object.values(checks);
      const lowestRatio = missing ? null : Math.min(...all.map(item => item.ratio));
      const weakest = [];
      for (const row of partRows) {
        const part = row.dataset.hcPart;
        const { value, threshold, ratio } = checks[part];
        row.dataset.state = value === null ? 'idle' : value >= threshold ? 'met' : 'below';
        const isWeakest = lowestRatio !== null && ratio === lowestRatio;
        row.toggleAttribute('data-weakest', isWeakest);
        if (isWeakest) weakest.push(row.cells[0].textContent);
        writeText(row.cells[1], formatForPart(part, value));
        writeText(row.cells[2], formatForPart(part, threshold));
        writeText(row.cells[3], value === null ? '—' : value >= threshold ? t('met', '达参考线') : t('below', '低于参考线'));
      }

      const label = targetName(target);
      if (missing) {
        showVerdict('idle', t('resultIncomplete', '还有 {count} 项配置待填写', { count: missing }),
          t('resultPartial', '下方显示已填写项目与 {target} 档位的对照。', { target: label }));
        return;
      }
      const below = all.filter(item => item.value < item.threshold).length;
      const title = below ? t('resultBelow', '有 {count} 项低于档位参考线', { count: below })
        : t('resultMet', '达到所选档位的参考线');
      showVerdict(below ? 'below' : 'met', title,
        t('weakest', '{target} · 相对参考线最弱：{parts}', { target: label, parts: formatList.format(weakest) }));
    }

    function showSnapshot(data) {
      snapshot = data;
      for (const picker of pickers) {
        picker.models = data[`${picker.kind}s`].map(item => ({ ...item, searchKey: normalize(item.name) }));
        picker.search.disabled = false;
        filterModels(picker);
      }
      renderOptions(storageSelect, data.storage.map(item => [item.id, storageName(item)]),
        t('chooseStorage', '选择储存选项'), storageSelect.value);
      const active = targetSelect.value || data.targets.find(item => item.id === '1080p-low')?.id || data.targets[0].id;
      renderOptions(targetSelect, data.targets.map(item => [item.id, targetName(item)]), null, active);
      for (const input of [targetSelect, ramInput, storageSelect]) input.disabled = false;

      targetRows = data.targets.map(item => {
        const row = document.createElement('tr');
        row.dataset.targetId = item.id;
        const heading = document.createElement('th');
        heading.scope = 'row';
        heading.textContent = targetName(item);
        row.append(heading);
        for (const [part, value] of [['gpu', item.gpuScore], ['cpu', item.cpuScore], ['ram', item.ramGb], ['vram', item.vramGb]]) {
          row.insertCell().textContent = formatForPart(part, value);
        }
        return row;
      });
      targetTable.replaceChildren(...targetRows);
      const time = document.createElement('time');
      time.dateTime = data.syncedAt;
      time.textContent = formatDate.format(new Date(data.syncedAt));
      synced.removeAttribute('data-i18n');
      synced.replaceChildren(time);
      updateComparison();
    }

    async function loadSnapshot() {
      if (signal.aborted || request) return;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      retry.setAttribute('aria-disabled', 'true');
      showFeed('loading', snapshot ? t('loadingCached', '正在检查更新。仍可使用已保存的快照。')
        : t('loading', '正在读取社区配置快照…'));
      let noSnapshot = false;
      try {
        const response = await fetch(ENDPOINT, {
          method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error',
          headers: { Accept: 'application/json' }, signal: controller.signal,
        });
        noSnapshot = response.status === 503;
        if (response.status !== 200) throw new Error('Hardware snapshot unavailable');
        const next = validateSnapshot(await response.json());
        if (!next) throw new Error('Invalid hardware snapshot');
        if (signal.aborted) return;
        if (snapshot && Date.parse(next.syncedAt) < Date.parse(snapshot.syncedAt)) {
          showFeed('cached', t('cachedNewer', '站点返回了较旧的快照，仍使用浏览器保存的较新数据。'));
          return;
        }
        rememberSnapshot(next);
        showSnapshot(next);
        if (next.stale || Date.now() - Date.parse(next.syncedAt) >= SYNC_INTERVAL_MS) {
          showFeed('stale', t('stale', '来源快照已超过同步间隔，显示上次成功同步的数据。'));
        } else {
          showFeed('ready', t('loaded', '已读取社区配置快照。'));
        }
      } catch {
        if (signal.aborted) return;
        if (snapshot) {
          showFeed('cached', t('cached', '暂时无法读取最新快照，显示本浏览器保存的数据。'));
        } else {
          showFeed('error', noSnapshot ? t('noSnapshot', '站点还没有配置快照。可以重试或查看数据来源。')
            : t('unavailable', '暂时无法读取配置快照。可以重试或查看数据来源。'));
          showVerdict('error', t('resultUnavailable', '暂时无法对照'), t('resultUnavailableHint', '读取配置快照后即可计算。'));
          writeText(targetTable.querySelector('td'), t('targetsUnavailable', '暂时无法读取目标档位。'));
        }
      } finally {
        window.clearTimeout(timeout);
        request = undefined;
        if (!signal.aborted) retry.setAttribute('aria-disabled', 'false');
      }
    }

    for (const picker of pickers) {
      picker.search.addEventListener('input', () => { filterModels(picker); updateComparison(); }, { signal });
      picker.select.addEventListener('change', () => { showModelInfo(picker); updateComparison(); }, { signal });
      picker.search.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || picker.select.disabled) return;
        event.preventDefault();
        picker.select.focus();
      }, { signal });
    }
    targetSelect.addEventListener('change', updateComparison, { signal });
    ramInput.addEventListener('input', updateComparison, { signal });
    storageSelect.addEventListener('change', updateComparison, { signal });
    retry.addEventListener('click', loadSnapshot, { signal });
    window.addEventListener('online', loadSnapshot, { signal });
    window.addEventListener('offline', () => {
      if (snapshot) showFeed('cached', t('cached', '暂时无法读取最新快照，显示本浏览器保存的数据。'));
    }, { signal });

    const cached = readSavedSnapshot();
    if (cached) showSnapshot(cached);
    void loadSnapshot();
    return leave;
  }

  if (window.PortPage?.routes?.hardware) window.PortPage.register(['hardware'], mount);
  else if (/^\/can-i-run\/?$/.test(window.location.pathname)) {
    const leave = mount();
    if (leave) window.addEventListener('pagehide', event => { if (!event.persisted) leave(); });
  }
})();
