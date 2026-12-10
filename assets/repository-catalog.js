(function (root, factory) {
  'use strict';
  const window = root.window ?? root;
  if (typeof module === 'object' && module.exports) module.exports = factory(window);
  else {
    const api = window.RepositoryCatalog = factory(window);
    if (typeof document !== 'undefined') {
      if (window.PortPage?.register) window.PortPage.register(['launcher'], api.mount);
      else api.mount({ signal: new AbortController().signal });
    }
  }
})(typeof globalThis === 'undefined' ? this : globalThis, function (window) {
  'use strict';

  const API_URL = 'https://api.ramirinko.top/repos';
  const VENDOR_ORDER = ['Nvidia', 'AMD', 'Intel'];
  function t(key, fallback, values) {
    const translate = window.SiteI18n?.t;
    if (translate) return translate(`pages.launcher.${key}`, fallback, values);
    if (!values) return fallback;
    return fallback.replace(/\{(\w+)\}/g, (part, name) => (Object.hasOwn(values, name) ? String(values[name]) : part));
  }
  const locale = () => window.SiteI18n?.locale
    || (typeof document !== 'undefined' ? document.documentElement.lang : '')
    || 'zh-CN';
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  const transitionDelay = () => (reducedMotion() ? 0 : 180);

  function localized(value) {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return '';
    return value[locale()] || value['zh-CN'] || value['en'] || value['ja'] || value['zh-TW'] || '';
  }

  function normalizeRepositories(payload) {
    const repositories = Array.isArray(payload) ? payload : payload?.repos;
    if (!Array.isArray(repositories)) throw new TypeError('Invalid repository catalog response');
    return repositories.filter(repo => repo && typeof repo.repo === 'string' && repo.repo.includes('/'));
  }

  function normalizeVendor(value) {
    const lower = String(value ?? '').trim().toLowerCase();
    if (lower.includes('nvidia') || lower === 'nv' || lower === 'geforce') return 'Nvidia';
    if (lower.includes('amd') || lower.includes('radeon') || lower === 'ati') return 'AMD';
    if (lower.includes('intel') || lower.includes('arc')) return 'Intel';
    return '';
  }

  function stringList(value) {
    const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
    return list.map(item => String(item ?? '').trim()).filter(Boolean);
  }

  function vendorList(value) {
    const list = stringList(value).map(normalizeVendor).filter(Boolean);
    return VENDOR_ORDER.filter(vendor => list.includes(vendor));
  }

  function categoryOf(repository) {
    const raw = repository.gpuVendor || repository.category || repository.gpu || '';
    return normalizeVendor(raw);
  }

  function iconUrl(repository) {
    const raw = repository.icon || repository.logo;
    if (typeof raw === 'string' && raw) {
      try {
        const url = new URL(raw, API_URL);
        if (url.protocol === 'https:' && ['api.ramirinko.top', 'vi.ramirinko.top', 'vix.ramirinko.top'].includes(url.hostname)) return url.href;
      } catch { /* Use the existing local owner-avatar route. */ }
    }
    const owner = repository.repo.split('/')[0].toLowerCase();
    return `/assets/repository-avatars/${encodeURIComponent(owner)}`;
  }

  function formatBytes(value) {
    const bytes = Number(value);
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    const units = ['B', 'KiB', 'MiB', 'GiB'];
    let size = bytes;
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
      size /= 1024;
      unit += 1;
    }
    return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
  }

  function executableFor(version) {
    if (version?.executable && typeof version.executable === 'object') return version.executable;
    if (version?.exe && typeof version.exe === 'object') return version.exe;
    if (typeof version?.exe === 'string') return { fileName: version.exe };
    const assets = Array.isArray(version?.assets) ? version.assets : [];
    return assets.find(asset => /\.exe$/i.test(asset?.name || asset?.fileName || '')) || null;
  }

  function executableKey(executable) {
    const sha256 = String(executable?.sha256 || '').trim().toLowerCase();
    if (!sha256) return '';
    return `${sha256}|${String(executable?.fileName || executable?.name || '')}`;
  }

  // One download per distinct binary: two builds that point at the very same EXE
  // bytes are collapsed instead of being offered as separate vendor downloads.
  function buildsFor(version, repository) {
    const declared = Array.isArray(version?.builds) ? version.builds : [];
    const builds = [];
    const seen = new Set();
    declared.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object') return;
      const executable = executableFor(entry);
      if (!executable) return;
      const key = executableKey(executable);
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      const compatibility = entry.gpuCompatibility && typeof entry.gpuCompatibility === 'object' ? entry.gpuCompatibility : {};
      builds.push({
        id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `build-${index + 1}`,
        label: localized(entry.label),
        vendors: vendorList(compatibility.vendors ?? entry.gpuVendors ?? entry.vendors),
        architectures: stringList(compatibility.architectures ?? entry.architectures),
        models: stringList(compatibility.models ?? entry.models),
        requires: stringList(entry.requires ?? compatibility.requires),
        executable,
        configFile: executable.configFile || entry.configFile || version?.configFile || '',
      });
    });
    if (builds.length) return builds;
    const executable = executableFor(version);
    if (!executable) return [];
    return [{
      id: 'default',
      label: '',
      vendors: [],
      architectures: [],
      models: [],
      requires: [],
      executable,
      configFile: executable.configFile || version?.configFile || '',
    }];
  }

  function compatibilityText(build) {
    const vendors = build.vendors.length ? build.vendors.join(' + ') : t('catalogBuildAnyGpu', '任意显卡');
    const detail = [...build.architectures, ...build.models].join(', ');
    return detail ? `${vendors} · ${detail}` : vendors;
  }

  function requiresText(build) {
    if (!build.requires.length) return '';
    return t('catalogBuildRequires', '需要 {name}', { name: build.requires.join(', ') });
  }

  function settingsFor(version) {
    const config = version?.config || version?.usage || version?.settings || version?.guide || null;
    if (Array.isArray(config)) return config;
    if (Array.isArray(config?.settings)) return config.settings;
    return [];
  }

  function renderSetting(setting) {
    const row = element('li', 'repo-setting');
    const label = element('strong', 'repo-setting-label', localized(setting?.label) || setting?.key || 'Setting');
    const valueParts = [];
    if (Array.isArray(setting?.options) && setting.options.length) valueParts.push(setting.options.join(' · '));
    else if (setting?.default !== undefined) valueParts.push(`${t('catalogDefault', '默认值')} ${String(setting.default)}`);
    if (setting?.note) valueParts.push(localized(setting.note));
    row.append(label, element('span', 'repo-setting-value', valueParts.join(' · ') || setting?.type || ''));
    return row;
  }

  function buildChips(build) {
    const tags = [...build.vendors, ...build.architectures];
    if (!tags.length) return null;
    const chips = element('span', 'repo-build-chips');
    tags.forEach(tag => {
      const vendor = normalizeVendor(tag);
      chips.append(element('span', `repo-build-chip${vendor ? ` is-${vendor.toLowerCase()}` : ''}`, tag));
    });
    return chips;
  }

  function buildOption(build, index, activeIndex, select) {
    const option = element('button', 'repo-build-option');
    option.type = 'button';
    option.setAttribute('aria-pressed', String(index === activeIndex));
    if (index === activeIndex) option.classList.add('is-active');
    option.append(element('strong', 'repo-build-name', build.label || build.id));
    const chips = buildChips(build);
    if (chips) option.append(chips);
    option.addEventListener('click', () => select(index));
    option.addEventListener('keydown', event => {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const next = (index + step + (option.parentElement?.children.length || 1)) % (option.parentElement?.children.length || 1);
      const sibling = option.parentElement?.children[next];
      sibling?.focus?.();
      select(next);
    });
    return option;
  }

  let panelSequence = 0;

  function renderVersionDetails(repository, version) {
    const versionName = String(version?.name || version?.version || version?.tag || t('catalogVersion', '构建版本'));
    const hintId = `repo-build-hint-${++panelSequence}`;
    const panel = element('div', 'repo-version-panel');
    const heading = element('div', 'repo-version-heading');
    heading.append(element('span', 'repo-version-label', t('catalogVersion', '构建版本')),
      element('strong', 'repo-version-name', versionName));
    const builds = buildsFor(version, repository);
    if (builds.length > 1) heading.append(element('span', 'repo-version-label', t('catalogBuilds', '{count} 个构建', { count: builds.length })));
    panel.append(heading);

    const assetHost = element('div', 'repo-build-assets');
    const compat = element('p', 'repo-build-compat');
    const requirement = element('p', 'repo-build-compat');
    const actionRow = element('div', 'repo-version-actions');
    const download = element('button', 'repo-download-button', t('catalogDownload', '登入後下載'));
    download.type = 'button';
    download.disabled = true;
    const hint = element('span', 'repo-download-hint', t('catalogDownloadPending', '儲存庫服務接通後，登入下載功能便會開放。'));
    download.title = hint.textContent;
    download.setAttribute('aria-describedby', hintId);
    hint.id = hintId;
    actionRow.append(download, hint);

    let activeIndex = 0;
    let optionNodes = [];

    function paint(index) {
      const build = builds[index];
      if (!build) {
        assetHost.replaceChildren();
        compat.textContent = '';
        requirement.textContent = '';
        return;
      }
      activeIndex = index;
      const executable = build.executable;
      const exeName = executable.fileName || executable.name || 'EXE';
      const exeMeta = [formatBytes(executable.sizeBytes ?? executable.size), executable.sha256 ? `SHA-256 ${String(executable.sha256).toLowerCase()}` : '']
        .filter(Boolean).join(' · ');
      const exeCard = element('div', 'repo-executable');
      exeCard.append(element('strong', '', exeName));
      if (exeMeta) exeCard.append(element('small', '', exeMeta));
      assetHost.replaceChildren(exeCard);
      assetHost.classList.remove('is-updating');
      void assetHost.offsetWidth;
      if (!reducedMotion()) assetHost.classList.add('is-updating');
      compat.textContent = compatibilityText(build);
      requirement.textContent = requiresText(build);
      requirement.hidden = !requirement.textContent;
      download.dataset.buildId = build.id;
      if (executable.assetId) download.dataset.assetId = String(executable.assetId);
      else delete download.dataset.assetId;
      download.dataset.fileName = exeName;
      optionNodes.forEach((node, item) => {
        const active = item === index;
        node.classList.toggle('is-active', active);
        node.setAttribute('aria-pressed', String(active));
      });
    }

    if (builds.length) {
      if (builds.length > 1) {
        const picker = element('div', 'repo-build-picker');
        picker.setAttribute('role', 'group');
        picker.setAttribute('aria-label', `${repository.repo} ${t('catalogBuildVariant', '显卡构建')}`);
        const select = index => {
          if (index === activeIndex) return;
          paint(index);
        };
        optionNodes = builds.map((build, index) => buildOption(build, index, activeIndex, select));
        optionNodes.forEach(node => picker.append(node));
        panel.append(picker);
      }
      panel.append(assetHost, compat, requirement);
      paint(0);
    } else {
      panel.append(element('p', 'repo-no-setup', t('catalogNoVersions', '暫無已發布版本')));
    }

    const settings = settingsFor(version);
    const setup = element('details', 'repo-setup');
    setup.append(element('summary', '', t('catalogSetup', '版本使用方法')));
    if (settings.length) {
      const settingList = element('ul', 'repo-settings-list');
      settings.forEach(setting => settingList.append(renderSetting(setting)));
      setup.append(settingList);
    } else {
      setup.append(element('p', 'repo-no-setup', t('catalogNoSetup', '此版本尚未发布使用设置。')));
    }

    const launch = version?.launch || version?.config?.launch;
    const shaderCache = version?.shaderCache || version?.config?.shaderCache;
    const precompile = shaderCache?.precompile || version?.precompile || version?.config?.precompile;
    const instructions = [
      ...(Array.isArray(launch?.arguments) ? [`${t('catalogArguments', '启动参数')} ${JSON.stringify(launch.arguments)}`] : []),
      ...(launch?.environment && typeof launch.environment === 'object' ? [`${t('catalogEnvironment', '环境变量')} ${JSON.stringify(launch.environment)}`] : []),
      ...(shaderCache?.environmentVariable ? [`${t('catalogShaderCache', '着色器缓存目录')} ${shaderCache.environmentVariable}`] : []),
      ...(precompile?.arguments ? [`${t('catalogPrecompile', '预编译')} ${JSON.stringify(precompile.arguments)}`] : []),
    ];
    if (instructions.length) setup.append(element('pre', 'repo-instructions', instructions.join('\n')));
    panel.append(setup, actionRow);
    return { panel, versionName, repository };
  }

  function renderRepository(repository) {
    const card = element('article', 'repo-card launcher-enter');
    const top = element('div', 'repo-card-top');
    const icon = element('img', 'repo-card-icon');
    icon.src = iconUrl(repository);
    icon.alt = '';
    icon.width = 48;
    icon.height = 48;
    icon.loading = 'lazy';
    icon.addEventListener('error', () => {
      icon.removeAttribute('src');
      icon.classList.add('is-missing');
      icon.setAttribute('aria-hidden', 'true');
    }, { once: true });

    const identity = element('div', 'repo-card-identity');
    const repoLink = element('a', 'repo-card-id', repository.repo);
    repoLink.href = `https://github.com/${repository.repo.split('/').map(encodeURIComponent).join('/')}`;
    repoLink.target = '_blank';
    repoLink.rel = 'noopener noreferrer';
    const title = element('h3', 'repo-card-title', localized(repository.title) || repository.repo.split('/').at(-1));
    identity.append(repoLink, title);
    const category = categoryOf(repository);
    const badge = element('span', `repo-vendor-badge ${category ? `is-${category.toLowerCase()}` : ''}`, category || t('catalogUnknownVendor', '未分类'));
    top.append(icon, identity, badge);
    card.append(top);
    card.append(element('p', 'repo-card-description', localized(repository.description) || t('catalogNoDescription', '暂无项目说明。')));

    const versions = Array.isArray(repository.versions) ? repository.versions : [];
    const selectorLabel = element('label', 'repo-version-select-label', `${t('catalogVersion', '构建版本')} · ${versions.length}`);
    const selector = element('select', 'repo-version-select');
    selector.setAttribute('aria-label', `${repository.repo} ${t('catalogVersion', '构建版本')}`);
    versions.forEach((version, index) => {
      const option = element('option', '', String(version?.name || version?.version || version?.tag || `${index + 1}`));
      option.value = String(index);
      selector.append(option);
    });
    if (!versions.length) {
      selector.disabled = true;
      selector.append(element('option', '', t('catalogNoVersions', '暫無已發布版本')));
    }
    selectorLabel.append(selector);
    card.append(selectorLabel);

    const versionHost = element('div', 'repo-version-host');
    function showVersion(index) {
      const token = Number(versionHost.dataset.renderToken || '0') + 1;
      versionHost.dataset.renderToken = String(token);
      const nextPanel = versions[index] ? renderVersionDetails(repository, versions[index]).panel : null;
      const previousPanel = versionHost.firstElementChild;
      if (!previousPanel) {
        if (nextPanel) versionHost.replaceChildren(nextPanel);
        return;
      }
      previousPanel.classList.add('is-leaving');
      window.setTimeout(() => {
        if (versionHost.dataset.renderToken !== String(token)) return;
        versionHost.replaceChildren(...(nextPanel ? [nextPanel] : []));
      }, transitionDelay());
    }
    if (versions.length) showVersion(0);
    selector.addEventListener('change', () => showVersion(Number(selector.value)));
    card.append(versionHost);
    return card;
  }

  function mount(options = {}) {
    const signal = options.signal || new AbortController().signal;
    const section = document.getElementById('repositoryCatalog');
    if (!section || signal.aborted) return;

    const search = section.querySelector('#repoCatalogSearch');
    const status = section.querySelector('#repoCatalogStatus');
    const grid = section.querySelector('#repoCatalogGrid');
    const retry = section.querySelector('#repoCatalogRetry');
    const filters = [...section.querySelectorAll('[data-category]')];
    const state = { repositories: [], category: 'all', query: '', renderToken: 0 };

    function applyFilters() {
      const query = state.query.trim().toLocaleLowerCase();
      const visible = state.repositories.filter(repository => {
        const category = categoryOf(repository);
        const haystack = `${repository.repo} ${localized(repository.title)} ${localized(repository.description)}`.toLocaleLowerCase();
        return (state.category === 'all' || category === state.category) && (!query || haystack.includes(query));
      });
      const token = ++state.renderToken;
      const nextCards = visible.map(renderRepository);
      const currentCards = [...grid.children];
      if (!currentCards.length) {
        grid.replaceChildren(...nextCards);
      } else {
        currentCards.forEach(card => card.classList.add('is-leaving'));
        window.setTimeout(() => {
          if (state.renderToken === token) grid.replaceChildren(...nextCards);
        }, transitionDelay());
      }
      status.textContent = visible.length
        ? t('catalogResults', '{count} repositories', { count: visible.length })
        : t('catalogNoResults', '沒有符合篩選條件的儲存庫。');
      status.dataset.state = visible.length ? 'ready' : 'empty';
    }

    async function loadCatalog() {
      if (signal.aborted) return;
      state.renderToken += 1;
      retry.hidden = true;
      status.textContent = t('catalogLoading', '正在載入儲存庫目錄…');
      status.dataset.state = 'loading';
      grid.replaceChildren();
      try {
        const response = await fetch(API_URL, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          credentials: 'omit',
          signal,
        });
        if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
        state.repositories = normalizeRepositories(await response.json());
        applyFilters();
      } catch (error) {
        if (error?.name === 'AbortError') return;
        state.repositories = [];
        state.renderToken += 1;
        grid.replaceChildren();
        status.textContent = t('catalogLoadError', '儲存庫目錄暫時無法使用。');
        status.dataset.state = 'error';
        retry.hidden = false;
      }
    }

    search.addEventListener('input', () => {
      state.query = search.value;
      applyFilters();
    }, { signal });
    search.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !search.value) return;
      event.preventDefault();
      search.value = '';
      state.query = '';
      applyFilters();
    }, { signal });
    document.addEventListener('keydown', event => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof window.HTMLElement &&
        (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      search.focus();
    }, { signal });
    filters.forEach(button => button.addEventListener('click', () => {
      state.category = button.dataset.category || 'all';
      filters.forEach(item => {
        const active = item === button;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-pressed', String(active));
      });
      applyFilters();
    }, { signal }));
    retry.addEventListener('click', loadCatalog, { signal });
    loadCatalog();
  }

  return {
    API_URL,
    normalizeRepositories,
    normalizeVendor,
    categoryOf,
    buildsFor,
    compatibilityText,
    requiresText,
    executableFor,
    formatBytes,
    renderVersionDetails,
    mount,
  };
});
