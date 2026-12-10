'use strict';

const { randomUUID } = require('node:crypto');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const VERSION = 1;
const FILE_PERMISSIONS = 0o600;
const DIRECTORY_PERMISSIONS = 0o700;
const MAX_ID_LENGTH = 256;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const POSIX = process.platform !== 'win32';
const writeQueues = new Map();

class CommunityRatingsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'CommunityRatingsError';
    this.status = status;
    this.code = code;
  }
}

function invalid() {
  return new CommunityRatingsError(400, 'invalid_community_rating', 'Invalid community rating');
}

function unavailable() {
  return new CommunityRatingsError(503, 'community_ratings_unavailable', 'Community ratings are temporarily unavailable');
}

function normalizeId(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH ||
      value.trim() !== value || /[\p{C}\p{Z}]/u.test(value)) throw invalid();
  return value;
}

function isLegacyVoterId(id) {
  return id.startsWith('anonymous-');
}

function normalizeAccountId(value) {
  const id = normalizeId(value);
  if (isLegacyVoterId(id)) throw invalid();
  return id;
}

function normalizeScores(value) {
  if (!Array.isArray(value) || value.length !== 3 ||
      !value.every(score => Number.isInteger(score) && score >= 1 && score <= 10)) throw invalid();
  return [...value];
}

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function emptyDocument() {
  return { version: VERSION, projects: new Map() };
}

function parseDocument(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw unavailable();
  }
  if (!exactKeys(value, ['version', 'projects']) || value.version !== VERSION ||
      !value.projects || typeof value.projects !== 'object' || Array.isArray(value.projects)) throw unavailable();

  const document = emptyDocument();
  for (const [rawProjectId, rawProject] of Object.entries(value.projects)) {
    let projectId;
    try {
      projectId = normalizeId(rawProjectId);
    } catch {
      throw unavailable();
    }
    if (!rawProject || typeof rawProject !== 'object' || Array.isArray(rawProject)) throw unavailable();
    const project = new Map();
    for (const [rawVoterId, ballot] of Object.entries(rawProject)) {
      try {
        // Read legacy anonymous entries without assigning them to an account.
        const voterId = normalizeId(rawVoterId);
        if (!exactKeys(ballot, ['scores', 'updatedAt'])) throw unavailable();
        const scores = normalizeScores(ballot.scores);
        if (typeof ballot.updatedAt !== 'string' || !Number.isFinite(Date.parse(ballot.updatedAt)) ||
            new Date(ballot.updatedAt).toISOString() !== ballot.updatedAt) throw unavailable();
        project.set(voterId, { scores, updatedAt: ballot.updatedAt });
      } catch (error) {
        if (error instanceof CommunityRatingsError && error.code === 'community_ratings_unavailable') throw error;
        throw unavailable();
      }
    }
    document.projects.set(projectId, project);
  }
  return document;
}

async function readDocument(file) {
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_FILE_BYTES || (POSIX && info.nlink !== 1)) throw unavailable();
    if (POSIX && (info.mode & 0o777) !== FILE_PERMISSIONS) {
      await handle.chmod(FILE_PERMISSIONS);
      if (((await handle.stat()).mode & 0o777) !== FILE_PERMISSIONS) throw unavailable();
    }
    const text = await handle.readFile('utf8');
    if (Buffer.byteLength(text, 'utf8') !== info.size || (await handle.stat()).size !== info.size) throw unavailable();
    return parseDocument(text);
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyDocument();
    if (error instanceof CommunityRatingsError) throw error;
    throw unavailable();
  } finally {
    await handle?.close().catch(() => {});
  }
}

function serializeDocument(document) {
  const projects = Object.create(null);
  for (const [projectId, ballots] of [...document.projects].sort(([a], [b]) => a.localeCompare(b))) {
    const entries = Object.create(null);
    for (const [voterId, ballot] of [...ballots].sort(([a], [b]) => a.localeCompare(b))) {
      entries[voterId] = { scores: [...ballot.scores], updatedAt: ballot.updatedAt };
    }
    projects[projectId] = entries;
  }
  return `${JSON.stringify({ version: VERSION, projects })}\n`;
}

async function atomicWrite(file, text) {
  const directory = path.dirname(file);
  const temporary = path.join(directory, `.community-ratings-${randomUUID()}.tmp`);
  let handle;
  try {
    await fs.mkdir(directory, { recursive: true, mode: DIRECTORY_PERMISSIONS });
    handle = await fs.open(temporary, 'wx', FILE_PERMISSIONS);
    if (POSIX) await handle.chmod(FILE_PERMISSIONS);
    await handle.writeFile(text, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporary, file);
    if (POSIX) {
      let directoryHandle;
      try {
        directoryHandle = await fs.open(directory, 'r');
        await directoryHandle.sync();
      } finally {
        await directoryHandle?.close().catch(() => {});
      }
    }
  } catch {
    await handle?.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
    throw unavailable();
  }
}

async function withFileWriteLock(file, operation) {
  const previous = writeQueues.get(file) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  writeQueues.set(file, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (writeQueues.get(file) === current) writeQueues.delete(file);
  }
}

/**
 * Aggregate one current ballot per account. Trimming is independent for each
 * dimension: samples of 3 or more lose one minimum and maximum; smaller samples
 * use the ordinary mean and are explicitly marked low-sample.
 *
 * @param {Array<{accountId: string, scores: number[]}>} ballots
 */
function aggregateRatings(ballots) {
  if (!Array.isArray(ballots)) throw invalid();
  const unique = new Map();
  for (const ballot of ballots) {
    if (!exactKeys(ballot, ['accountId', 'scores'])) throw invalid();
    unique.set(normalizeId(ballot.accountId), normalizeScores(ballot.scores));
  }

  const voterCount = unique.size;
  const dimensions = [0, 1, 2].map(index => {
    const scores = [...unique.values()].map(rating => rating[index]).sort((a, b) => a - b);
    if (scores.length === 0) return { score: null, voterCount: 0, lowSample: false };
    const lowSample = scores.length < 3;
    if (!lowSample) {
      scores.shift();
      scores.pop();
    }
    return {
      score: scores.reduce((sum, score) => sum + score, 0) / scores.length,
      voterCount,
      lowSample,
    };
  });
  const eligible = voterCount >= 3;
  return {
    overall: voterCount === 0 ? null : dimensions.reduce((sum, dimension) => sum + dimension.score, 0) / 3,
    voterCount,
    dimensions,
    eligible,
    topListEligible: eligible,
  };
}

function ownRating(projectId, ballot) {
  if (!ballot) return null;
  return { projectId, scores: [...ballot.scores], updatedAt: ballot.updatedAt };
}

/**
 * Create a runtime-only JSON community-rating store.
 *
 * Public methods:
 * - upsertRating(projectId, accountId, scores): replace this account's ballot.
 * - listAggregates([projectIds]): return sanitized aggregates of account ballots;
 *   an explicit ID list includes unrated projects with an empty aggregate.
 * - getOwnRating(projectId, accountId): caller-only rating for prefill, or null.
 *
 * @param {{filePath: string, now?: () => number|Date}} options
 */
function createCommunityRatingsStore({ filePath, now = Date.now } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || typeof now !== 'function') {
    throw new TypeError('filePath must be absolute and now must be a function');
  }
  const file = path.resolve(filePath);

  return Object.freeze({
    async upsertRating(projectInput, accountInput, scoreInput) {
      const projectId = normalizeId(projectInput);
      const accountId = normalizeAccountId(accountInput);
      const scores = normalizeScores(scoreInput);
      let timestamp;
      try {
        const value = now();
        timestamp = new Date(value instanceof Date ? value.getTime() : value).toISOString();
      } catch {
        throw unavailable();
      }
      return withFileWriteLock(file, async () => {
        const document = await readDocument(file);
        let project = document.projects.get(projectId);
        if (!project) {
          project = new Map();
          document.projects.set(projectId, project);
        }
        const ballot = { scores: [...scores], updatedAt: timestamp };
        project.set(accountId, ballot);
        await atomicWrite(file, serializeDocument(document));
        return ownRating(projectId, ballot);
      });
    },

    async listAggregates(projectInputs) {
      const requested = projectInputs === undefined ? null : (() => {
        if (!Array.isArray(projectInputs)) throw invalid();
        return [...new Set(projectInputs.map(normalizeId))];
      })();
      const document = await readDocument(file);
      const projectIds = requested ?? [...document.projects.keys()].sort((a, b) => a.localeCompare(b));
      return projectIds.map(projectId => {
        // Old anonymous ballots stay in the file, but cannot contribute to the
        // same ranking as account ballots: their ownership cannot be verified.
        const ballots = [...(document.projects.get(projectId)?.entries() ?? [])]
          .filter(([voterId]) => !isLegacyVoterId(voterId))
          .map(([accountId, ballot]) => ({ accountId, scores: ballot.scores }));
        return { projectId, ...aggregateRatings(ballots) };
      });
    },

    async getOwnRating(projectInput, accountInput) {
      const projectId = normalizeId(projectInput);
      const accountId = normalizeAccountId(accountInput);
      const document = await readDocument(file);
      return ownRating(projectId, document.projects.get(projectId)?.get(accountId));
    },
  });
}

module.exports = { aggregateRatings, createCommunityRatingsStore, CommunityRatingsError };