(() => {
  'use strict';

  const form = document.getElementById('harness-login-form');
  const username = document.getElementById('harness-username');
  const password = document.getElementById('harness-password');
  const button = document.getElementById('harness-login-submit');
  const feedback = document.getElementById('harness-login-feedback');
  let pending = false;

  function failureMessage(response) {
    if (response.status === 401) return '登录失败。请检查站长账号和密码；账号不能处于待改密状态。';
    if (response.status === 403) return '此请求或账号未获准访问 Harness。';
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'));
      return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 900
        ? `尝试次数过多，请在 ${seconds} 秒后重试。` : '尝试次数过多，请稍后重试。';
    }
    if (response.status === 400 || response.status === 413 || response.status === 415) return '登录请求格式有误，请重新输入。';
    return '登录暂时不可用，请稍后重试。';
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    if (!username.value.trim()) {
      feedback.textContent = '请输入站长账号。';
      username.focus();
      return;
    }

    pending = true;
    button.disabled = true;
    button.textContent = '正在登录…';
    form.setAttribute('aria-busy', 'true');
    feedback.textContent = '正在验证站长账号…';
    let leaving = false;
    try {
      const request = fetch('/api/harness/session', {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.value.trim(), password: password.value }),
      });
      password.value = '';
      const response = await request;
      if (!response.ok) {
        feedback.textContent = failureMessage(response);
        return;
      }
      const result = await response.json();
      if (result?.authenticated !== true || result?.account?.role !== 'owner') {
        feedback.textContent = '未能建立站长会话，请重试。';
        return;
      }
      feedback.textContent = '已登录，正在打开控制台…';
      window.location.replace('/harness/');
      leaving = true;
    } catch {
      feedback.textContent = '无法连接 Harness，请稍后重试。';
    } finally {
      password.value = '';
      if (!leaving) {
        pending = false;
        button.disabled = false;
        button.textContent = '登录';
        form.removeAttribute('aria-busy');
        password.focus();
      }
    }
  });

  button.disabled = false;
})();
