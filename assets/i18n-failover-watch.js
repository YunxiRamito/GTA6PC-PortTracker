(() => {
  'use strict';

  const i18n = window.SiteI18n;
  if (!i18n) return;
  i18n.register({
    'failover.heading': [
      'The primary server is offline. Switching you to the backup server temporarily.',
      'メインサーバーに接続できません。一時的に予備サーバーへ切り替えます。',
      '主伺服器網路下線，即將為你暫時切換到備用伺服器',
    ],
    'failover.waiting': [
      'The primary server is offline. Please wait.',
      'メインサーバーに接続できません。しばらくお待ちください。',
      '主伺服器網路下線，請耐心等待',
    ],
  });
  i18n.apply();
})();
