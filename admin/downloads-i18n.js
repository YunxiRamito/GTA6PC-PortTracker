// Locale choices mirror assets/i18n.js without mounting or translating the rest of the console.
(() => {
  'use strict';

  const simplified = 'zh-CN';
  const traditional = 'zh-Hant';
  const storageKey = 'port-tracker:language-preference:v2';
  const supported = new Set([simplified, traditional, 'en', 'ja', 'auto']);
  const requested = new URLSearchParams(window.location.search).get('lang');
  const site = window.SiteI18n;

  function preference() {
    if (supported.has(requested)) {
      try { window.localStorage.setItem(storageKey, requested); } catch { /* Optional storage. */ }
      return requested;
    }
    if (supported.has(site?.locale)) return site.locale;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (supported.has(saved)) return saved;
      const previous = window.localStorage.getItem('port-tracker:language-preference') ??
        window.localStorage.getItem('port-tracker:locale');
      if (previous !== simplified && supported.has(previous)) return previous;
    } catch { /* Optional storage. */ }
    return 'auto';
  }

  function detectLocale() {
    const browser = window.navigator;
    for (const tag of [...(browser?.languages ?? []), browser?.language]) {
      if (typeof tag !== 'string') continue;
      let info;
      try { info = new Intl.Locale(tag); } catch { continue; }
      const { language, script, region } = info;
      if (language === 'en' || language === 'ja') return language;
      if (language !== 'zh' && language !== 'yue') continue;
      if (script === 'Hans') return simplified;
      if (script === 'Hant' || ['TW', 'HK', 'MO'].includes(region) || (language === 'yue' && !region)) return traditional;
      return simplified;
    }
    return simplified;
  }

  const choice = preference();
  const locale = choice === 'auto' ? detectLocale() : choice;
  const messages = {
    title: ['文件直链', 'File links', 'ファイル直リンク'],
    eyebrow: ['CONTENT / {number} FILE LINKS', 'CONTENT / {number} FILE LINKS', 'コンテンツ / {number} ファイルリンク'],
    console: ['控制台', 'Console', '管理コンソール'],
    intro: ['上传后会生成主站下载链接。知道链接的人都能下载，请勿上传私密文件。', 'Uploads get a download link on the main site. Anyone with the link can download the file, so do not upload private files.', 'アップロードすると、リンクを知っている人はメインサイトからファイルをダウンロードできます。'],
    uploadTitle: ['上传文件', 'Upload a file', 'ファイルをアップロード'],
    limit: ['每次上传一个文件，格式不限，最大 {size}。', 'Upload one file at a time. Any format, up to {size}.', '形式を問わず、{size} までのファイルを一度に1件アップロードできます。'],
    choose: ['选择文件', 'Choose file', 'ファイルを選ぶ'],
    noSelection: ['未选择文件', 'No file selected', 'ファイルが選択されていません'],
    upload: ['上传', 'Upload', 'アップロード'],
    progress: ['上传进度', 'Upload progress', 'アップロードの進行状況'],
    uploading: ['正在上传…', 'Uploading…', 'アップロード中…'],
    saving: ['文件已传输，等待服务器确认…', 'Transfer complete. Waiting for confirmation…', '転送が完了しました。サーバーの応答を待っています…'],
    uploaded: ['上传成功，可在列表中复制链接。', 'File uploaded. Copy its link from the list.', 'アップロードしました。一覧からリンクをコピーできます。'],
    listTitle: ['已上传文件', 'Uploaded files', 'ファイル一覧'],
    catalogLink: ['公开下载页', 'Public downloads', '公開ダウンロード'],
    catalogCount: ['公开显示：{listed} / {total}', 'Listed: {listed} / {total}', '公開中：{listed} / {total}'],
    refresh: ['刷新列表', 'Refresh list', '一覧を更新'],
    loading: ['正在加载文件列表…', 'Loading files…', 'ファイル一覧を読み込み中…'],
    empty: ['还没有文件。上传后，可在这里复制下载链接。', 'No files yet. Upload a file to get a download link.', 'ファイルはまだありません。アップロードすると、ここからリンクをコピーできます。'],
    refreshed: ['列表已更新。', 'File list refreshed.', '一覧を更新しました。'],
    copy: ['复制链接', 'Copy link', 'リンクをコピー'],
    download: ['下载', 'Download', 'ダウンロード'],
    downloadCount: ['约 {value} 次下载', 'Est. downloads: {value}', '推定ダウンロード数：{value}'],
    downloadCountHint: ['按不同 IP 地址估算。', 'Estimated from distinct IP addresses.', '異なるIPアドレスの数に基づく推計値です。'],
    listingToggle: ['在下载页显示', 'Show on downloads page', 'ダウンロードページに表示'],
    listingHint: ['从下载页隐藏后，直链仍可用。', 'Hiding a file from the downloads page keeps its direct link working.', 'ダウンロードページで非表示にしても、直リンクは引き続き使えます。'],
    listingSaving: ['正在更新显示状态…', 'Updating visibility…', '公開設定を更新中…'],
    listingShown: ['已在下载页显示。', 'Shown on the downloads page.', 'ダウンロードページに表示しました。'],
    listingHidden: ['已从下载页隐藏，直链仍可用。', 'Hidden. The direct link still works.', '非表示にしました。直リンクは引き続き使えます。'],
    listingFailed: ['未能更新显示状态。{detail}', 'Could not update visibility. {detail}', '公開設定を変更できませんでした。{detail}'],
    delete: ['删除', 'Delete', '削除'],
    copyTitle: ['手动复制链接', 'Copy the link manually', 'リンクを手動でコピー'],
    copyHelp: ['无法自动复制。请选中链接，用系统的复制命令复制。', 'Automatic copy is unavailable. Select the link and use your device’s copy command.', '自動コピーできません。リンクを選択し、お使いの端末のコピー機能でコピーしてください。'],
    link: ['下载链接', 'Download link', 'ダウンロードリンク'],
    selectLink: ['全选链接', 'Select link', 'リンクを全選択'],
    close: ['关闭', 'Close', '閉じる'],
    copied: ['下载链接已复制。', 'Download link copied.', 'ダウンロードリンクをコピーしました。'],
    deleteTitle: ['删除文件？', 'Delete this file?', 'ファイルを削除しますか？'],
    deleteDescription: ['删除后，下载链接会失效，且无法恢复文件。', 'The download link will stop working. The file cannot be restored.', '削除するとダウンロードリンクが無効になり、ファイルを復元できません。'],
    cancel: ['取消', 'Cancel', 'キャンセル'],
    deleting: ['正在删除文件…', 'Deleting file…', 'ファイルを削除中…'],
    deleted: ['文件已删除，下载链接已失效。', 'File deleted. Its download link no longer works.', 'ファイルを削除しました。ダウンロードリンクは無効になりました。'],
    bytes: ['{value} 字节', '{value} B', '{value} バイト'],
    scaledSize: ['{value} {unit}', '{value} {unit}', '{value} {unit}'],
    loadFailed: ['未能加载列表。{detail}', 'Could not load the file list. {detail}', '一覧を読み込めませんでした。{detail}'],
    uploadFailed: ['上传失败。{detail}', 'Upload failed. {detail}', 'アップロードできませんでした。{detail}'],
    deleteFailed: ['删除失败。{detail}', 'Deletion failed. {detail}', '削除できませんでした。{detail}'],
    invalid_name: ['文件名无效。请重命名后再试。', 'The file name is not valid. Rename the file and try again.', 'ファイル名が無効です。名前を変更してもう一度お試しください。'],
    file_too_large: ['文件超过 {size} 上限。', 'The file exceeds the {size} limit.', 'ファイルが上限の {size} を超えています。'],
    upload_rejected: ['上传被服务器拒绝。请选择更小的文件后重试。', 'The server rejected the upload. Try a smaller file.', 'サーバーがアップロードを拒否しました。より小さいファイルでお試しください。'],
    file_not_found: ['文件已删除或不存在。', 'The file has already been deleted or does not exist.', 'ファイルは削除済みか、存在しません。'],
    downloads_unavailable: ['下载服务暂不可用，请稍后重试。', 'The download service is unavailable. Try again later.', 'ダウンロードサービスを利用できません。しばらくしてからお試しください。'],
    upload_in_progress: ['当前上传请求较多，请稍后重试。', 'The upload service is busy. Try again shortly.', 'アップロードが混み合っています。しばらくしてからお試しください。'],
    invalid_upload: ['服务器未能接收文件。请重新选择后再试。', 'The server could not accept the file. Choose the file again and retry.', 'サーバーがファイルを受信できませんでした。もう一度ファイルを選択してお試しください。'],
    invalid_listing: ['服务器拒绝了显示状态。请刷新列表后重试。', 'The server rejected the visibility setting. Refresh the list and try again.', 'サーバーが公開設定を受け付けませんでした。一覧を更新して再試行してください。'],
    unauthorized: ['请重新登录控制台，再试一次。', 'Sign in to the console again and retry.', '管理コンソールに再ログインしてからお試しください。'],
    forbidden: ['当前账号没有操作权限。', 'This account does not have permission.', 'このアカウントには操作権限がありません。'],
    rateLimited: ['请求过于频繁，请稍后重试。', 'Too many requests. Try again shortly.', 'リクエストが多すぎます。しばらくしてからお試しください。'],
    serverError: ['服务器暂时无法完成请求，请稍后重试。', 'The server could not complete the request. Try again later.', 'サーバーがリクエストを処理できませんでした。しばらくしてからお試しください。'],
    network: ['未收到服务器确认。请检查连接并刷新列表。', 'No confirmation from the server. Check your connection and refresh the list.', 'サーバーの確認を受け取れませんでした。接続を確認して一覧を更新してください。'],
    unexpected: ['服务器返回了无法识别的响应。请刷新列表再确认。', 'The server returned an unexpected response. Refresh the list to check the result.', 'サーバーから予期しない応答がありました。一覧を更新して結果を確認してください。'],
    requestError: ['请求失败（HTTP {status}）。', 'Request failed (HTTP {status}).', 'リクエストに失敗しました（HTTP {status}）。'],
  };

  let convert;
  const ready = locale !== traditional || window.OpenCC ? Promise.resolve() : new Promise(resolve => {
    // The existing converter is large; load it only for Traditional Chinese.
    const script = document.createElement('script');
    script.src = '/assets/vendor/opencc-cn2t-1.4.2.js';
    script.addEventListener('load', resolve, { once: true });
    script.addEventListener('error', resolve, { once: true });
    document.head.append(script);
  });

  function t(key, values = {}) {
    const [zh, en, ja] = messages[key];
    let text = zh;
    if (locale === 'en') text = en;
    else if (locale === 'ja') text = ja;
    else if (locale === traditional) {
      convert ??= window.OpenCC?.Converter?.({ from: 'cn', to: 'tw' });
      text = convert?.(zh) ?? zh;
    }
    return text.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
  }

  window.AdminDownloadsI18n = Object.freeze({ locale, ready, t });
})();
