(() => {
  'use strict';

  // Fictional, fixed scores. Practice ratings never feed this list.
  const examples = [
    { repo: 'demo-workshop/aurora-runner', scores: [8.7, 8.0, 8.5], voters: 12 },
    { repo: 'demo-workshop/frame-lab', scores: [8.1, 7.7, 7.6], voters: 8 },
    { repo: 'demo-workshop/shader-notebook', scores: [7.4, 7.0, 7.2], voters: 5 },
  ];
  const t = (key, fallback, values) => window.SiteI18n.t(`pages.communityRating.${key}`, fallback, values);
  const ratingUrl = repo => window.SiteI18n.url(`/community-rating/?projectId=${encodeURIComponent(repo)}`);
  const byId = id => document.getElementById(`communityRating${id}`);
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const scoreText = score => score.toFixed(1);

  function makeRow({ repo, scores, voters }, index) {
    const secondary = index > 0;
    const [visuals, framerate, stability] = scores.map(scoreText);
    const score = scores.reduce((total, value) => total + value, 0) / scores.length;
    const row = element('li', `community-rating-leaderboard-item${secondary ? ' is-secondary' : ''}`);
    const header = element('div', 'community-rating-leaderboard-header');
    const rank = element('span', 'community-rating-rank', String(index + 1).padStart(2, '0'));
    rank.setAttribute('aria-hidden', 'true');
    const link = element('a', 'community-rating-project-link');
    link.href = ratingUrl(repo);
    link.title = repo;
    const slash = repo.indexOf('/');
    if (secondary) link.append(repo.slice(0, slash + 1), element('wbr'), repo.slice(slash + 1));
    else link.textContent = repo;
    header.append(rank, link);
    const wrap = element('span', 'community-rating-overall-wrap');
    wrap.append(element('strong', 'community-rating-overall', scoreText(score)), element('span', 'community-rating-scale-label', '/10'));
    const meter = element('span', 'community-rating-meter');
    meter.setAttribute('aria-hidden', 'true');
    const fill = element('span', 'community-rating-meter-fill');
    fill.style.width = `${score * 10}%`;
    meter.append(fill);
    const count = element('span', 'community-rating-voter-count', t('voters', '{count}人', { count: voters }));
    const badge = element(secondary ? 'span' : 'div', secondary ? 'community-rating-secondary-score' : 'community-rating-featured-score');
    badge.append(wrap, meter);
    if (secondary) {
      const meta = element('div', 'community-rating-secondary-meta');
      meta.append(badge, count);
      row.append(header, meta);
    } else {
      const details = element('div', 'community-rating-leaderboard-details');
      details.append(element('span', 'community-rating-dimension-summary', t('dimensions', '画面 {visuals} · 帧率 {framerate} · 稳定性 {stability}',
        { visuals, framerate, stability })), count);
      row.append(header, details, badge);
    }
    return row;
  }

  const leaderboard = byId('Leaderboard');
  if (leaderboard) leaderboard.replaceChildren(...examples.map(makeRow));

  const form = byId('Form');
  if (!form) return;
  const project = byId('Project');
  const inputs = ['Visuals', 'Framerate', 'Stability'].map(byId);
  const status = byId('SaveStatus');
  const key = repo => `port-tracker:rating-demo:${repo}`;
  const validScores = scores => Array.isArray(scores) && scores.length === 3 && scores.every(value => Number.isInteger(value) && value >= 1 && value <= 10);
  const repos = new Set(examples.map(entry => entry.repo));
  for (const { repo } of examples) {
    const option = element('option', '', repo);
    option.value = repo;
    project.append(option);
  }
  const selected = new URL(location.href).searchParams.get('projectId');
  project.value = repos.has(selected) ? selected : examples[0].repo;

  function syncOutputs() {
    inputs.forEach(input => { form.querySelector(`output[for="${input.id}"]`).value = input.value; });
  }

  function loadLocalRating() {
    let stored;
    try { stored = JSON.parse(window.localStorage.getItem(key(project.value))); } catch { /* Storage may be unavailable. */ }
    const scores = validScores(stored) ? stored : [5, 5, 5];
    inputs.forEach((input, index) => { input.value = String(scores[index]); });
    syncOutputs();
    status.textContent = '';
    status.dataset.state = '';
  }

  inputs.forEach(input => input.addEventListener('input', syncOutputs));
  project.addEventListener('change', loadLocalRating);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const scores = inputs.map(input => Number(input.value));
    if (!repos.has(project.value) || !validScores(scores)) return;
    try {
      window.localStorage.setItem(key(project.value), JSON.stringify(scores));
      status.textContent = t('saved', '已保存到当前浏览器。');
      status.dataset.state = 'success';
    } catch {
      status.textContent = t('unavailable', '当前浏览器无法保存此评分。');
      status.dataset.state = 'error';
    }
  });
  loadLocalRating();
  form.hidden = form.inert = false;
})();
