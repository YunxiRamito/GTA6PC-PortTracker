'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { TYPES, STATUSES, projectMilestoneLabel } = require('./_content');
const { BUILD_TRANSLATION_FIELDS, NEWS_TRANSLATION_FIELDS, copyTranslations } = require('./_content-locale');
const { overall: portOverall, MODEL_VERSION, MILESTONES, FACTOR_WEIGHTS, QUALITY_WEIGHTS, FPS_CURVE } = require('../assets/port-score');
const { createProgressHistory, todayBeijing } = require('./_progress-history');
const { createGitHubStats } = require('./_github-stats');

const stored = JSON.parse(fs.readFileSync(path.join(__dirname, 'github-snapshot.json'), 'utf8'));
const repoKey = repo => repo.toLowerCase();
const snapshotMeta = new Map(Object.entries(stored.projects));
const token = process.env.GITHUB_TOKEN || '';
const DAY = 24 * 60 * 60_000;
const LIVE_TIMELINE_LIMIT = 100;
const newestFirst = (a, b) => Date.parse(b.date) - Date.parse(a.date);

function buildView(build) {
  const { title, summary, sourceLabel, sourceUrl, portProgress } = build;
  return { title, summary, sourceLabel, sourceUrl, portProgress, status: 'progress', ...copyTranslations(build, BUILD_TRANSLATION_FIELDS) };
}

function createDashboard({ fetchGitHub = fetch, now = Date.now, initial = snapshotMeta, progressHistoryPath = null, cachePath = null } = {}) {
  const githubStats = createGitHubStats({ fetchGitHub, now, initial, token, cachePath, generatedAt: stored.generatedAt });
  // The unversioned history belongs to older scoring models. Never append current scores to it.
  const historyPath = progressHistoryPath && path.parse(progressHistoryPath);
  const progressHistory = historyPath ? createProgressHistory({
    filePath: path.join(historyPath.dir, `${historyPath.name}.v${MODEL_VERSION}${historyPath.ext}`), now,
  }) : null;
  let lastHistoryKey = '';

  function get(content, { recordHistory = true } = {}) {
    const byType = {}, byStatus = {};
    let totalStars = 0, activeWeek = 0;
    const sevenDaysAgo = now() - 7 * DAY;
    const projects = content.projects.map(p => {
      const gh = githubStats.get(p.repo);
      const github = gh ? { stars: gh.stars, forks: gh.forks, openIssues: gh.openIssues, pushedAt: gh.pushedAt } : null;
      totalStars += github?.stars || 0;
      if (github?.pushedAt && Date.parse(github.pushedAt) >= sevenDaysAgo) activeWeek++;
      byType[p.type] = (byType[p.type] || 0) + 1;
      byStatus[p.status] = (byStatus[p.status] || 0) + 1;
      return {
        ...p, id: p.repo.replace('/', '__'), url: `https://github.com/${p.repo}`,
        typeLabel: TYPES[p.type].label, statusLabel: STATUSES[p.status].label, statusColor: STATUSES[p.status].color,
        daysSincePush: github?.pushedAt ? Math.max(0, Math.floor((now() - Date.parse(github.pushedAt)) / DAY)) : null, github,
      };
    });
    const repos = new Set(projects.map(p => repoKey(p.repo)));
    const editorial = content.news.map(n => ({
      id: n.id, correction: n.correction === true, repo: n.repo || '', date: n.date, title: n.title, kind: 'milestone',
      url: n.sourceUrl || (n.repo ? `https://github.com/${n.repo}` : ''), ...copyTranslations(n, NEWS_TRANSLATION_FIELDS),
    }));
    const currentLive = githubStats.getTimeline().filter(n => repos.has(repoKey(n.repo))).sort(newestFirst).slice(0, LIVE_TIMELINE_LIMIT);
    const timeline = [...editorial, ...currentLive].sort(newestFirst);

    // Port progress overall score
    const { privateRepositories: configured, communityBuild: legacy } = content.roadmap || {};
    const hasPrivateList = Array.isArray(configured);
    const communityBuild = !hasPrivateList && legacy ? { id: 'community-build', ...buildView(legacy) } : null;
    const privateRepositories = hasPrivateList ? configured.map(build => ({
      id: `private-repo-${build.id}`, slug: build.id, ...buildView(build),
    })) : [];
    if (communityBuild) {
      const slug = legacy.title.trim().toLowerCase() === 'cgbj' ? 'cgbj' : 'legacy';
      privateRepositories.push({ ...communityBuild, id: `private-repo-${slug}`, slug });
    }
    // Keep the legacy ranked ID for old clients, without ranking the alias twice.
    const portOv = portOverall([...projects, ...(communityBuild ? [communityBuild] : privateRepositories)]);
    const portProgress = {
      modelVersion: MODEL_VERSION,
      milestones: MILESTONES,
      factorWeights: FACTOR_WEIGHTS,
      qualityWeights: QUALITY_WEIGHTS,
      fpsCurve: FPS_CURVE,
      score: portOv.score,
      leaderId: portOv.leader ? portOv.leader.project.id : null,
      leaderName: portOv.leader ? portOv.leader.project.title : null,
      leaderReached: portOv.leader ? portOv.leader.reached : null,
      leaderReachedLabel: portOv.leader ? portOv.leader.reachedLabel : null,
      top3avg: portOv.top3avg,
      furthestMilestone: portOv.furthestMilestone,
      furthestMilestoneLabel: portOv.furthestMilestoneLabel,
      rankedCount: portOv.rankedCount,
      bootsCount: portOv.bootsCount,
      ranked: portOv.ranked.map(r => ({ id: r.project.id, score: r.score, reached: r.reached, reachedLabel: r.reachedLabel,
        factors: r.factors, qualityCap: r.qualityCap, benchmarkFps: r.benchmarkFps,
        benchmarkFpsUpper: r.benchmarkFpsUpper ?? null, benchmarkFpsMethod: r.benchmarkFpsMethod ?? null })),
      rank: Object.fromEntries(portOv.ranked.map((r, i) => [r.project.id, i + 1])),
      history: progressHistory ? progressHistory.read() : [],
    };

    // Record the first sample of each Beijing day and refresh it if any tracked value changes.
    if (recordHistory && progressHistory && portOv.rankedCount > 0) {
      const histKey = JSON.stringify([todayBeijing(now()), portOv.score, portProgress.leaderId,
        portOv.top3avg, portOv.furthestMilestone, portOv.rankedCount]);
      if (histKey !== lastHistoryKey) {
        lastHistoryKey = histKey;
        progressHistory.record({
          leader: portOv.score,
          leaderId: portOv.leader ? portOv.leader.project.id : '',
          top3avg: portOv.top3avg,
          furthest: portOv.furthestMilestone,
          ranked: portOv.rankedCount,
        }).catch(() => {});
      }
    }

    const result = {
      ...githubStats.getStatus(projects),
      config: { hasToken: Boolean(token), cacheMinutes: githubStats.cacheMinutes, liveTimeline: Boolean(token) },
      types: TYPES, statuses: STATUSES, stats: { total: projects.length, totalStars, activeWeek, byType, byStatus },
      projects: projects.map(projectMilestoneLabel), privateRepositories: privateRepositories.map(projectMilestoneLabel),
      timeline, progress: portProgress,
      ...(communityBuild ? { communityBuild: projectMilestoneLabel(communityBuild) } : {}),
    };
    const external = content.roadmap?.externalProgress;
    if (external && typeof external === 'object' && !Array.isArray(external)) {
      result.externalProgress = {
        title: external.title,
        score: external.score,
        summary: external.summary,
        sourceLabel: external.sourceLabel,
        sourceUrl: external.sourceUrl,
        ...copyTranslations(external, BUILD_TRANSLATION_FIELDS),
      };
    }
    return result;
  }
  return { get, refreshGitHub: githubStats.schedule };
}

module.exports = { createDashboard };
