'use strict';
(() => {
  const text = {
    'zh-CN': { title:'个人中心', checking:'正在检查授权…', ready:'请确认以此账号继续。此接力只允许在本页面查看个人资料，不授予后台管理权限。', confirm:'继续查看个人资料', done:'已连接 Launcher VI 账号；仅可查看自己的资料。', same:'当前已登录同一账号。', conflict:'浏览器已登录其他账号。为保护你的账号，此处不会自动切换。请使用独立浏览器窗口重试。', invalid:'链接无效或已过期，请返回 Launcher VI 重新打开。', failed:'暂时无法完成接力，请返回 Launcher VI 重试。', login:'前往网站正常登录', label:'用户名', uid:'UID' },
    'zh-Hant': { title:'個人中心', checking:'正在檢查授權…', ready:'請確認以此帳號繼續。此接力只允許在本頁檢視個人資料，不授予後台管理權限。', confirm:'繼續檢視個人資料', done:'已連接 Launcher VI 帳號；僅可檢視自己的資料。', same:'目前已登入同一帳號。', conflict:'瀏覽器已登入其他帳號。為保護你的帳號，此處不會自動切換。請使用獨立瀏覽器視窗重試。', invalid:'連結無效或已過期，請返回 Launcher VI 重新開啟。', failed:'暫時無法完成接力，請返回 Launcher VI 重試。', login:'前往網站正常登入', label:'使用者名稱', uid:'UID' },
    en: { title:'Personal center', checking:'Checking authorization…', ready:'Confirm this account to continue. This handoff only permits viewing your profile here; it does not grant admin access.', confirm:'Continue to my profile', done:'Connected to your Launcher VI account. Your profile is read-only.', same:'You are already signed in as this account.', conflict:'A different account is signed in on this browser. To protect your account, it will not be replaced. Try a separate browser window.', invalid:'This link has expired or is invalid. Open it again from Launcher VI.', failed:'The handoff could not be completed. Please retry from Launcher VI.', login:'Sign in to the website normally', label:'Username', uid:'UID' },
    ja: { title:'個人センター', checking:'認証を確認しています…', ready:'このアカウントで続行することを確認してください。この連携では、このページでのプロフィール閲覧のみ可能です。管理権限は付与されません。', confirm:'プロフィールを見る', done:'Launcher VI アカウントに接続しました。閲覧専用です。', same:'同じアカウントでログイン済みです。', conflict:'ブラウザーでは別のアカウントでログイン中です。安全のため、自動的に切り替えません。別のブラウザーウィンドウでお試しください。', invalid:'リンクが無効か期限切れです。Launcher VI から開き直してください。', failed:'連携を完了できませんでした。Launcher VI から再試行してください。', login:'通常の方法でサイトにログイン', label:'ユーザー名', uid:'UID' }
  };
  // Remove fragment synchronously before any asynchronous operation. Never persist or log the ticket.
  const raw = location.hash;
  history.replaceState(null, '', location.pathname);
  const fields = new URLSearchParams(raw.startsWith('#') ? raw.slice(1) : '');
  let ticket = fields.get('ticket');
  const lang = Object.hasOwn(text, fields.get('lang')) ? fields.get('lang') : 'zh-CN';
  const copy = text[lang];
  document.documentElement.lang = lang;
  document.title = copy.title + ' · Ramirinko';
  const $ = id => document.getElementById(id);
  $('title').textContent = copy.title;
  $('status').textContent = copy.checking;
  $('scope').textContent = copy.ready;
  $('confirm').textContent = copy.confirm;
  $('login').textContent = copy.login;
  function show(profile) {
    $('account').hidden = false;
    $('nickname').textContent = profile.nickname || profile.username;
    $('identity').textContent = copy.label + ': ' + profile.username + ' · ' + copy.uid + ': ' + profile.uid;
    if (profile.avatar && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(profile.avatar)) { $('avatar').src = profile.avatar; $('avatar').hidden = false; }
  }
  async function api(path, body) {
    const response = await fetch(path, { method: 'POST', headers: {'Content-Type':'application/json'}, credentials:'same-origin', cache:'no-store', referrerPolicy:'no-referrer', body: JSON.stringify({ticket:body}) });
    const result = await response.json();
    return { status: response.status, result };
  }
  function fail(kind) { $('status').textContent = copy[kind] || copy.failed; $('scope').hidden = true; $('confirm').hidden = true; ticket = null; }
  const openFullProfile = () => location.replace('/admin/#/account/profile');
  if (!raw) {
    void fetch('/api/launcher/personal/profile', {credentials:'same-origin',cache:'no-store',referrerPolicy:'no-referrer'})
      .then(async response => {
        if (!response.ok) throw Error();
        const result = await response.json();
        if (!result.profile) throw Error();
        if (result.sessionKind === 'admin') return openFullProfile();
        if (result.sessionKind !== 'scoped') throw Error();
        show(result.profile);
        $('status').textContent = copy.same;
        $('login').hidden = false;
      }).catch(() => fail('invalid'));
    return;
  }
  if (fields.getAll('ticket').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(ticket || '') ||
      fields.getAll('lang').length > 1 || [...fields.keys()].some(key => key !== 'ticket' && key !== 'lang')) { fail('invalid'); return; }
  void (async () => {
    try {
      const {status,result} = await api('/api/launcher/personal/inspect', ticket);
      if (status === 409) return fail('conflict');
      if (status !== 200 || !result.profile) return fail('invalid');
      if (result.sessionKind === 'admin') {
        ticket = null;
        return openFullProfile();
      }
      if (result.sessionKind === 'scoped') {
        show(result.profile);
        ticket = null;
        $('status').textContent = copy.same;
        return;
      }
      if (result.sessionKind !== 'none') return fail('failed');
      show(result.profile);
      $('status').textContent = copy.ready;
      $('scope').hidden = false;
      $('confirm').hidden = false;
      $('confirm').focus();
    } catch { fail('failed'); }
  })();
  $('confirm').addEventListener('click', async () => {
    if (!ticket) return;
    $('confirm').disabled = true;
    const selected = ticket;
    ticket = null;
    try {
      const {status,result} = await api('/api/launcher/personal/confirm', selected);
      if (status !== 200) return fail(status === 409 ? 'conflict' : 'invalid');
      if (result.sessionKind === 'admin') return openFullProfile();
      if (result.sessionKind !== 'scoped') return fail('failed');
      show(result.profile);
      $('status').textContent = copy.done;
      $('scope').hidden = true;
      $('confirm').hidden = true;
      $('login').hidden = false;
    } catch { fail('failed'); }
  });
})();
