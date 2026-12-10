(function (root, factory) {
  'use strict';
  const window = root.window ?? root;
  if (typeof module === 'object' && module.exports) module.exports = factory(window);
  else {
    const api = window.LauncherRelease = factory(window);
    if (typeof document !== 'undefined') {
      if (window.PortPage?.register) window.PortPage.register(['launcher'], api.mount);
      else api.mount({ signal: new AbortController().signal });
    }
  }
})(typeof globalThis === 'undefined' ? this : globalThis, function (window) {
  'use strict';

  // 下载按钮指向 R2 上的固定安装包地址（LauncherVI-Setup-latest.exe），发版时由
  // tools\publish-update.ps1 覆盖。签名清单只用来把页面上的版本号对齐到最新构建。
  const MANIFEST_URL = 'https://dl.ramirinko.top/launcher/manifest.json';
  const SETUP_URL = 'https://dl.ramirinko.top/launcher/setup/LauncherVI-Setup-latest.exe';
  const VERSION = /^\d{1,4}(?:\.\d{1,4}){1,3}(?:-[0-9A-Za-z.]{1,24})?$/;

  function decodePayload(encoded) {
    if (typeof encoded !== 'string' || !encoded.trim()) throw new TypeError('Missing manifest payload');
    const binary = window.atob(encoded.trim());
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function latestVersion(manifest) {
    if (!manifest || manifest.schema !== 1) return '';
    const version = String(manifest.version ?? '').trim();
    return VERSION.test(version) ? version : '';
  }

  function applyVersion(version) {
    for (const node of document.querySelectorAll('[data-launcher-version]')) node.textContent = version;
  }

  async function mount({ signal } = {}) {
    try {
      const response = await window.fetch(MANIFEST_URL, {
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      });
      if (!response.ok) return '';
      const version = latestVersion(decodePayload((await response.json())?.payload));
      if (version) applyVersion(version);
      return version;
    } catch {
      // Offline, blocked, or an unreadable manifest keeps the version baked into the page.
      return '';
    }
  }

  return { MANIFEST_URL, SETUP_URL, decodePayload, latestVersion, mount };
});
