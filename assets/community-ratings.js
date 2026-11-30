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

  // Use the same fictional repositories as the demo archive, with two zero-vote examples.
  const seedVotes = new Map(examples.map(({ repo, voters }) => [repo, voters]));
  seedVotes.set('demo-workshop/input-garden', 0);
  seedVotes.set('demo-workshop/archive-atlas', 0);
  const participation = byId('Participation');
  const unrated = byId('Unrated');
  const selectedRepo = byId('SelectedRepo');
  const project = byId('Project');
  const inputs = ['Visuals', 'Framerate', 'Stability'].map(byId);
  const status = byId('SaveStatus');
  const key = repo => 'port-tracker:rating-demo:' + repo;
  const validScores = scores => Array.isArray(scores) && scores.length === 3 && scores.every(value => Number.isInteger(value) && value >= 1 && value <= 10);

  function readLocalRating(repo) {
    try {
      const stored = JSON.parse(window.localStorage.getItem(key(repo)));
      if (validScores(stored)) return stored;
    } catch { /* Storage may be unavailable. */ }
    return null;
  }

  // Count a browser's valid ballot once, regardless of how often it is edited.
  const countFor = repo => seedVotes.get(repo) + Number(readLocalRating(repo) !== null);

  function syncOutputs() {
    inputs.forEach(input => { form.querySelector('output[for="' + input.id + '"]').value = input.value; });
  }

  function syncSelection() {
    for (const button of participation.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.repo === project.value));
    }
    unrated.value = countFor(project.value) === 0 ? project.value : '';
  }

  function chooseProject(repo, moveFocus = false) {
    if (!seedVotes.has(repo) || repo === project.value) return;
    project.value = repo;
    selectedRepo.textContent = t('selected', '当前仓库：{repo}', { repo });
    const scores = readLocalRating(repo) ?? [5, 5, 5];
    inputs.forEach((input, index) => { input.value = String(scores[index]); });
    syncOutputs();
    status.textContent = '';
    status.dataset.state = '';
    form.hidden = form.inert = false;
    syncSelection();
    if (moveFocus) selectedRepo.focus();
  }

  function renderDirectory() {
    const byRepo = (a, b) => a.repo.localeCompare(b.repo, 'en');
    const rows = [...seedVotes.keys()].map(repo => ({ repo, voters: countFor(repo) }));
    const rated = rows.filter(({ voters }) => voters > 0).sort((a, b) => b.voters - a.voters || byRepo(a, b));
    const withoutVotes = rows.filter(({ voters }) => voters === 0).sort(byRepo);
    participation.replaceChildren(...rated.map(({ repo, voters }) => {
      const row = element('li');
      const button = element('button', 'community-rating-choice');
      button.type = 'button';
      button.dataset.repo = repo;
      button.append(element('span', 'community-rating-choice-repo', repo),
        element('span', 'community-rating-voter-count', t(voters === 1 ? 'oneVoter' : 'voters', '{count}人', { count: voters })));
      button.addEventListener('click', () => chooseProject(repo, true));
      row.append(button);
      return row;
    }));
    const placeholder = element('option', '', withoutVotes.length
      ? t('unratedPlaceholder', '选择尚未评分的示例仓库…') : t('unratedEmpty', '没有尚未评分的示例仓库。'));
    placeholder.value = '';
    unrated.replaceChildren(placeholder, ...withoutVotes.map(({ repo }) => {
      const option = element('option', '', repo);
      option.value = repo;
      return option;
    }));
    unrated.disabled = !withoutVotes.length;
    syncSelection();
    return rated[0]?.repo;
  }

  inputs.forEach(input => input.addEventListener('input', syncOutputs));
  unrated.addEventListener('change', () => {
    if (countFor(unrated.value) === 0) chooseProject(unrated.value, true);
    else syncSelection();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const repo = project.value;
    const scores = inputs.map(input => Number(input.value));
    if (!seedVotes.has(repo) || !validScores(scores)) return;
    const firstLocalRating = readLocalRating(repo) === null;
    try {
      window.localStorage.setItem(key(repo), JSON.stringify(scores));
    } catch {
      status.textContent = t('unavailable', '当前浏览器无法保存此评分。');
      status.dataset.state = 'error';
      return;
    }
    if (firstLocalRating) renderDirectory();
    status.textContent = t('saved', '已保存到当前浏览器。');
    status.dataset.state = 'success';
  });

  const requested = new URL(location.href).searchParams.get('projectId');
  const first = renderDirectory();
  chooseProject(seedVotes.has(requested) ? requested : first);
})();
