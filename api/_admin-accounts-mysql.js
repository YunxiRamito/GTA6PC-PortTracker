"use strict";

const {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt,
  timingSafeEqual,
} = require("node:crypto");
const { promisify, TextDecoder } = require("node:util");
const { inflateSync } = require("node:zlib");
const { ContentError } = require("./_content");
const { cleanDanmakuNickname } = require("./_danmaku-filter");

const deriveKey = promisify(scrypt);
const VERSION = 1,
  MAX_AVATAR_BYTES = 72 * 1024,
  AVATAR_SIZE = 128;
const PNG_PREFIX = "data:image/png;base64,",
  PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const PNG_CHANNELS = { 2: 3, 6: 4 },
  SECRET_BYTES = 32;
const EMAIL_LOCAL =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const EMAIL_DOMAIN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const EMPTY_PROFILE = { nickname: "", email: "", avatar: "" },
  PROFILE_KEYS = new Set(Object.keys(EMPTY_PROFILE));
const ROLES = new Set(["owner", "admin", "moderator", "user"]),
  LIMITED_ROLES = new Set(["moderator", "user"]);
const ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX_32 = /^[0-9a-f]{64}$/,
  PASSWORD_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SCRYPT_OPTIONS = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const storageError = () => new ContentError(503, "账号存储暂时不可用");
const forbidden = () => new ContentError(403, "无权管理账号");
const avatarError = () =>
  new ContentError(400, "头像须为 128×128 的 PNG，且不超过 72 KiB");
const timestampIsValid = (x) => Number.isSafeInteger(x) && x >= 0;
const CRC = Uint32Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
  return v;
});
function validUsername(x) {
  return (
    typeof x === "string" &&
    x.length >= 3 &&
    x.length <= 32 &&
    !/[^A-Za-z0-9._-]/.test(x)
  );
}
function passwordLength(x) {
  if (typeof x !== "string" || x.length > 256 || /[\uD800-\uDFFF]/u.test(x))
    return 0;
  return Array.from(x).length;
}
function validPasswordInput(x) {
  const n = passwordLength(x);
  return n > 0 && n <= 128;
}
function checkNewPassword(x) {
  const n = passwordLength(x);
  if (n < 8 || n > 128 || !/[A-Za-z]/.test(x))
    throw new ContentError(
      400,
      "密码至少 8 个字符，并包含至少 1 个英文字母，最多 128 个字符",
    );
}
function checkUsername(x) {
  if (!validUsername(x))
    throw new ContentError(400, "用户名须为 3–32 个英文字母、数字或 . _ -");
}
function checkRole(x) {
  if (!ROLES.has(x)) throw new ContentError(400, "账号角色无效");
}
function identity({
  id,
  uid,
  username,
  role,
  credentialVersion,
  needsPasswordChange,
  nickname,
}) {
  return {
    id,
    uid,
    username,
    role,
    credentialVersion,
    needsPasswordChange,
    nickname,
  };
}
function profile(a) {
  return { ...identity(a), email: a.email, avatar: a.avatar };
}
function normalizeNickname(x) {
  const n =
    typeof x === "string" && x.length <= 128 ? cleanDanmakuNickname(x) : null;
  if (n === null) throw new ContentError(400, "昵称不符合要求，请换一个");
  return n;
}
function nicknameKey(x) {
  return x ? x.normalize("NFKC").toLocaleLowerCase("en-US") : "";
}
function normalizeEmail(x) {
  if (typeof x !== "string" || x.length > 254 || /[^\x20-\x7e]/.test(x))
    throw new ContentError(400, "邮箱格式有误");
  const s = x.trim();
  if (!s) return "";
  const [l, d, e] = s.split("@");
  if (
    !d ||
    e !== undefined ||
    l.length > 64 ||
    !EMAIL_LOCAL.test(l) ||
    !EMAIL_DOMAIN.test(d)
  )
    throw new ContentError(400, "邮箱格式有误");
  return `${l}@${d.toLowerCase()}`;
}
function pngCRC(data) {
  let c = 0xffffffff;
  for (const b of data) c = (c >>> 8) ^ CRC[(c ^ b) & 255];
  return (c ^ 0xffffffff) >>> 0;
}
function checkPngPixels(chunks, stride) {
  const data = Buffer.concat(chunks),
    size = AVATAR_SIZE * stride;
  try {
    const { buffer, engine } = inflateSync(data, {
      maxOutputLength: size,
      info: true,
    });
    if (buffer.length !== size || engine.bytesWritten !== data.length) throw 0;
    for (let i = 0; i < size; i += stride) if (buffer[i] > 4) throw 0;
  } catch {
    throw avatarError();
  }
}
function cleanAvatar(x) {
  if (x === "") return "";
  if (
    typeof x !== "string" ||
    !x.startsWith(PNG_PREFIX) ||
    x.length > PNG_PREFIX.length + 4 * Math.ceil(MAX_AVATAR_BYTES / 3)
  )
    throw avatarError();
  const encoded = x.slice(PNG_PREFIX.length),
    png = Buffer.from(encoded, "base64");
  if (
    png.length > MAX_AVATAR_BYTES ||
    png.toString("base64") !== encoded ||
    !png.subarray(0, 8).equals(PNG_SIGNATURE)
  )
    throw avatarError();
  const kept = [PNG_SIGNATURE],
    images = [];
  let stride = 0,
    colorType,
    trans = false,
    ended = false;
  for (let off = 8; off + 12 <= png.length; ) {
    const len = png.readUInt32BE(off),
      end = off + 12 + len;
    if (end > png.length) throw avatarError();
    const type = png.toString("latin1", off + 4, off + 8),
      data = png.subarray(off + 8, end - 4);
    if (
      !/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type) ||
      pngCRC(png.subarray(off + 4, end - 4)) !== png.readUInt32BE(end - 4) ||
      (!stride && type !== "IHDR")
    )
      throw avatarError();
    const chunk = png.subarray(off, end);
    off = end;
    if (type === "IHDR") {
      colorType = data[9];
      if (
        stride ||
        len !== 13 ||
        data.readUInt32BE(0) !== 128 ||
        data.readUInt32BE(4) !== 128 ||
        data[8] !== 8 ||
        !PNG_CHANNELS[colorType] ||
        data[10] ||
        data[11] ||
        data[12]
      )
        throw avatarError();
      stride = 1 + 128 * PNG_CHANNELS[colorType];
    } else if (type === "IDAT") {
      if (ended) throw avatarError();
      images.push(data);
    } else if (type === "IEND") {
      if (len || end !== png.length || !images.length) throw avatarError();
      checkPngPixels(images, stride);
      kept.push(chunk);
      return PNG_PREFIX + Buffer.concat(kept).toString("base64");
    } else if (type === "tRNS") {
      if (
        trans ||
        images.length ||
        colorType !== 2 ||
        len !== 6 ||
        data[0] ||
        data[2] ||
        data[4]
      )
        throw avatarError();
      trans = true;
    } else {
      if (type !== "PLTE" && /^[A-Z]/.test(type)) throw avatarError();
      if (images.length) ended = true;
      continue;
    }
    kept.push(chunk);
  }
  throw avatarError();
}
function profileFields({ nickname, email, avatar }, current = EMPTY_PROFILE) {
  return {
    nickname:
      nickname === undefined
        ? current.nickname
        : normalizeNickname(nickname ?? ""),
    email: email === undefined ? current.email : normalizeEmail(email ?? ""),
    avatar: avatar === undefined ? current.avatar : cleanAvatar(avatar ?? ""),
  };
}
async function hashPassword(p, salt) {
  try {
    return await deriveKey(p, Buffer.from(salt, "hex"), 32, SCRYPT_OPTIONS);
  } catch {
    throw storageError();
  }
}
async function newCredential(p) {
  const salt = randomBytes(32).toString("hex");
  return { salt, hash: (await hashPassword(p, salt)).toString("hex") };
}
async function verifyPassword(a, p) {
  const x = await hashPassword(p, a.salt),
    y = Buffer.from(a.hash, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}
function keyBytes(key) {
  if (Buffer.isBuffer(key)) {
    if (key.length !== 32)
      throw new TypeError("encryptionKey must be exactly 32 bytes");
    return Buffer.from(key);
  }
  if (
    typeof key !== "string" ||
    !/^(?:[A-Za-z0-9+/]{4}){10}[A-Za-z0-9+/]{3}=$/.test(key)
  )
    throw new TypeError(
      "encryptionKey must be a 32-byte Buffer or canonical base64",
    );
  const b = Buffer.from(key, "base64");
  if (b.length !== 32 || b.toString("base64") !== key)
    throw new TypeError(
      "encryptionKey must be a 32-byte Buffer or canonical base64",
    );
  return b;
}
function makeCrypto(key) {
  const root = keyBytes(key);
  const enc = Buffer.from(
    hkdfSync(
      "sha256",
      root,
      Buffer.from("gta6-admin-accounts-v1"),
      Buffer.from("payload-encryption"),
      32,
    ),
  );
  const idx = Buffer.from(
    hkdfSync(
      "sha256",
      root,
      Buffer.from("gta6-admin-accounts-v1"),
      Buffer.from("blind-index"),
      32,
    ),
  );
  root.fill(0);
  return {
    encrypt(value) {
      const nonce = randomBytes(12),
        c = createCipheriv("aes-256-gcm", enc, nonce);
      c.setAAD(Buffer.from("admin-account-payload-v1"));
      const body = Buffer.concat([
        c.update(JSON.stringify(value), "utf8"),
        c.final(),
      ]);
      return Buffer.concat([nonce, c.getAuthTag(), body]);
    },
    decrypt(blob) {
      try {
        const b = Buffer.from(blob);
        if (b.length < 29) throw 0;
        const d = createDecipheriv("aes-256-gcm", enc, b.subarray(0, 12));
        d.setAAD(Buffer.from("admin-account-payload-v1"));
        d.setAuthTag(b.subarray(12, 28));
        const v = JSON.parse(
          Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"),
        );
        return v;
      } catch {
        throw storageError();
      }
    },
    index(kind, value) {
      return createHmac("sha256", idx)
        .update(kind + "\0" + value, "utf8")
        .digest();
    },
  };
}
function mysqlDuplicate(e) {
  return e?.code === "ER_DUP_ENTRY" || e?.errno === 1062;
}
function accountFromRow(row, crypt) {
  const p = crypt.decrypt(row.payload);
  const a = { id: row.id, uid: Number(row.uid), ...p };
  if (
    !ID.test(a.id) ||
    !Number.isSafeInteger(a.uid) ||
    a.uid < 1 ||
    a.uid >= Number.MAX_SAFE_INTEGER ||
    !validUsername(a.username) ||
    !ROLES.has(a.role) ||
    !Number.isSafeInteger(a.credentialVersion) ||
    a.credentialVersion < 1 ||
    typeof a.needsPasswordChange !== "boolean" ||
    !HEX_32.test(a.salt) ||
    !HEX_32.test(a.hash) ||
    !timestampIsValid(a.createdAt) ||
    !timestampIsValid(a.updatedAt)
  )
    throw storageError();
  return a;
}
function createAdminAccountsMysql(options = {}) {
  const {
    pool: injectedPool,
    connection,
    bootstrap,
    confirmedInitialOwner,
    allowEmpty = false,
    initializeSchema = true,
    now = Date.now,
  } = options;
  if (
    typeof now !== "function" ||
    typeof allowEmpty !== "boolean" ||
    typeof initializeSchema !== "boolean"
  )
    throw storageError();
  const crypt = makeCrypto(options.encryptionKey);
  let pool = injectedPool,
    state,
    initializing,
    closing,
    closed = false,
    activeReaders = 0,
    readersDrained,
    resolveReadersDrained,
    pending = Promise.resolve();
  async function getPool() {
    if (closed) throw storageError();
    if (pool) return pool;
    if (!connection) throw storageError();
    try {
      const mysql = require("mysql2/promise");
      pool = mysql.createPool(connection);
      return pool;
    } catch {
      throw storageError();
    }
  }
  async function query(conn, sql, args = []) {
    try {
      return await conn.execute(sql, args);
    } catch (e) {
      if (mysqlDuplicate(e))
        throw new ContentError(409, "用户名或昵称已被使用");
      if (e instanceof ContentError) throw e;
      throw storageError();
    }
  }
  function timestamp() {
    const t = now();
    if (!timestampIsValid(t)) throw storageError();
    return t;
  }
  function loaded() {
    if (!state) throw storageError();
    return state;
  }
  function serialize(fn) {
    if (closing || closed) return Promise.reject(storageError());
    const p = pending.then(fn);
    pending = p.catch(() => {});
    return p;
  }
  function beginRead() {
    if (closing || closed) throw storageError();
    if (activeReaders++ === 0)
      readersDrained = new Promise((resolve) => {
        resolveReadersDrained = resolve;
      });
  }
  function endRead() {
    if (--activeReaders === 0) {
      resolveReadersDrained?.();
      readersDrained = undefined;
      resolveReadersDrained = undefined;
    }
  }
  let closePromise;
  function close() {
    if (closePromise) return closePromise;
    closing = true;
    closePromise = (async () => {
      try {
        await initializing?.catch(() => {});
        await pending;
        if (activeReaders) await readersDrained;
        const currentPool = pool;
        pool = undefined;
        if (typeof currentPool?.end === "function") await currentPool.end();
      } finally {
        closed = true;
      }
    })();
    return closePromise;
  }
  const schema = [
    `CREATE TABLE IF NOT EXISTS admin_account_counters (counter_id TINYINT UNSIGNED NOT NULL PRIMARY KEY, next_uid BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB`,
    `CREATE TABLE IF NOT EXISTS admin_accounts (id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, uid BIGINT UNSIGNED NOT NULL UNIQUE, username_idx BINARY(32) NOT NULL UNIQUE, nickname_idx BINARY(32) NULL, payload MEDIUMBLOB NOT NULL, KEY nickname_idx_lookup (nickname_idx)) ENGINE=InnoDB`,
  ];
  async function readRows(conn) {
    const [rows] = await query(
      conn,
      "SELECT id, uid, username_idx, nickname_idx, payload FROM admin_accounts ORDER BY uid",
    );
    const accounts = rows.map((r) => accountFromRow(r, crypt));
    if (accounts.length && !accounts.some((a) => a.role === "owner"))
      throw storageError();
    const ids = new Set(),
      users = new Set();
    for (const a of accounts) {
      const u = a.username.toLowerCase();
      if (ids.has(a.id) || users.has(u))
        throw storageError();
      ids.add(a.id);
      users.add(u);
    }
    return accounts;
  }
  function cache(accounts, nextUid) {
    const byId = new Map(),
      byUsername = new Map(),
      byUid = new Map();
    for (const a of accounts) {
      byId.set(a.id, a);
      byUsername.set(a.username.toLowerCase(), a.id);
      byUid.set(a.uid, a.id);
    }
    state = { byId, byUsername, byUid, nextUid };
  }
  function createAccountChanges(accounts = new Map()) {
    const changes = new Map();
    let size = accounts.size;
    return {
      changes,
      get size() {
        return size;
      },
      get(id) {
        return changes.has(id) ? changes.get(id) || undefined : accounts.get(id);
      },
      set(id, account) {
        const previous = this.get(id);
        if (!previous) size++;
        changes.set(id, account);
        return this;
      },
      delete(id) {
        if (!this.get(id)) return false;
        size--;
        changes.set(id, null);
        return true;
      },
      *values() {
        for (const [id, account] of accounts) {
          if (!changes.has(id)) yield account;
          else if (changes.get(id)) yield changes.get(id);
        }
        for (const [id, account] of changes) {
          if (!accounts.has(id) && account) yield account;
        }
      },
    };
  }
  function applyCacheChanges(changes, nextUid) {
    if (!state) {
      state = {
        byId: new Map(),
        byUsername: new Map(),
        byUid: new Map(),
        nextUid,
      };
    }
    for (const [id, account] of changes) {
      const previous = state.byId.get(id);
      if (previous) {
        state.byUsername.delete(previous.username.toLowerCase());
        state.byUid.delete(previous.uid);
      }
      if (!account) {
        state.byId.delete(id);
        continue;
      }
      state.byId.set(id, account);
      state.byUsername.set(account.username.toLowerCase(), id);
      state.byUid.set(account.uid, id);
    }
    state.nextUid = nextUid;
  }
  function rowValues(a) {
    const payload = {
      username: a.username,
      role: a.role,
      credentialVersion: a.credentialVersion,
      needsPasswordChange: a.needsPasswordChange,
      salt: a.salt,
      hash: a.hash,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      nickname: a.nickname,
      email: a.email,
      avatar: a.avatar,
    };
    return [
      a.id,
      a.uid,
      crypt.index("username", a.username.toLowerCase()),
      nicknameKey(a.nickname)
        ? crypt.index("nickname", nicknameKey(a.nickname))
        : null,
      crypt.encrypt(payload),
    ];
  }
  async function insertRow(conn, account) {
    // A collision on any unique key must fail, never redirect an update.
    await query(
      conn,
      "INSERT INTO admin_accounts (id,uid,username_idx,nickname_idx,payload) VALUES (?,?,?,?,?)",
      rowValues(account),
    );
  }
  async function updateRow(conn, account) {
    const values = rowValues(account);
    const [result] = await query(
      conn,
      "UPDATE admin_accounts SET uid=?, username_idx=?, nickname_idx=?, payload=? WHERE id=?",
      [...values.slice(1), account.id],
    );
    if (result.affectedRows !== 1) throw storageError();
  }
  async function indexedAccountExists(conn, column, value, excludeId) {
    const exclusion = excludeId ? " AND id<>?" : "";
    const args = excludeId ? [value, excludeId] : [value];
    const [rows] = await query(
      conn,
      `SELECT id FROM admin_accounts WHERE ${column}=?${exclusion} LIMIT 1`,
      args,
    );
    return rows.length > 0;
  }
  async function assertUsernameAvailable(conn, username) {
    const exists = await indexedAccountExists(
      conn,
      "username_idx",
      crypt.index("username", username.toLowerCase()),
    );
    if (exists) throw new ContentError(409, "用户名已被使用");
  }
  async function assertNicknameAvailable(conn, nickname, excludeId) {
    if (!nickname) return;
    const normalized = nicknameKey(nickname);
    const exists = await indexedAccountExists(
      conn,
      "nickname_idx",
      crypt.index("nickname", normalized),
      excludeId,
    );
    if (exists)
      throw new ContentError(409, "这个昵称已被使用，请换一个。");
  }
  async function transaction(work, { lockCounter = true } = {}) {
    const p = await getPool();
    const c = await p.getConnection();
    let begun = false,
      commitAttempted = false,
      nextUid,
      result,
      changes;
    try {
      await c.beginTransaction();
      begun = true;
      if (lockCounter) {
        const [counter] = await query(
          c,
          "SELECT next_uid FROM admin_account_counters WHERE counter_id=1 FOR UPDATE",
        );
        if (!counter.length) throw storageError();
        nextUid = Number(counter[0].next_uid);
      } else {
        nextUid = loaded().nextUid;
      }
      changes = createAccountChanges(state?.byId);
      result = await work(c, changes, nextUid);
      commitAttempted = true;
      await c.commit();
      begun = false;
    } catch (e) {
      if (commitAttempted) {
        // A lost commit response is ambiguous. Invalidate the cache and reject
        // all future work until the service restarts and reloads committed state.
        state = undefined;
        closing = true;
      }
      if (begun)
        try {
          await c.rollback();
        } catch {}
      if (mysqlDuplicate(e))
        throw new ContentError(409, "用户名或昵称已被使用");
      if (e instanceof ContentError) throw e;
      throw storageError();
    } finally {
      c.release();
    }
    applyCacheChanges(changes.changes, result.nextUid ?? nextUid);
    return result.value;
  }
  async function initialize() {
    if (closing || closed) throw storageError();
    if (state) return;
    if (!initializing)
      initializing = (async () => {
        const p = await getPool();
        if (initializeSchema) {
          for (const sql of schema) await query(p, sql);
          const [nicknameIndexes] = await query(
            p,
            "SELECT index_name, non_unique FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='admin_accounts' AND column_name='nickname_idx'",
          );
          const legacyUniqueIndex = nicknameIndexes.find((index) =>
            String(index.index_name ?? index.INDEX_NAME) === "nickname_idx" &&
            Number(index.non_unique ?? index.NON_UNIQUE) === 0,
          );
          if (legacyUniqueIndex) {
            await query(
              p,
              "ALTER TABLE admin_accounts DROP INDEX nickname_idx, ADD INDEX nickname_idx_lookup (nickname_idx)",
            );
          }
          const c = await p.getConnection();
          try {
            await c.beginTransaction();
            await query(
              c,
              "INSERT IGNORE INTO admin_account_counters (counter_id,next_uid) VALUES (1,1)",
            );
            await c.commit();
          } catch {
            await c.rollback().catch(() => {});
            throw storageError();
          } finally {
            c.release();
          }
        }
        let c2 = await p.getConnection();
        try {
          const rows = await readRows(c2);
          if (!rows.length) throw storageError();
          const [counters] = await query(
            c2,
            "SELECT next_uid FROM admin_account_counters WHERE counter_id=1",
          );
          cache(rows, Number(counters[0].next_uid));
        } catch (e) {
          if (!(e instanceof ContentError)) throw e; // Empty schema may be bootstrapped below.
          const [existing] = await query(
            c2,
            "SELECT COUNT(*) AS n FROM admin_accounts",
          );
          if (Number(existing[0].n) !== 0) throw e;
          if (allowEmpty) {
            const [counterRows] = await query(
              c2,
              "SELECT next_uid FROM admin_account_counters WHERE counter_id=1",
            );
            cache([], Number(counterRows[0].next_uid));
            return;
          }
          if (bootstrap === undefined)
            throw new ContentError(503, "请先配置初始所有者账号");
          const { username, password } = bootstrap ?? {};
          checkUsername(username);
          checkNewPassword(password);
          const cred = await newCredential(password),
            at = timestamp(),
            owner = {
              id: randomUUID(),
              uid: 1,
              username,
              role: "owner",
              credentialVersion: 1,
              needsPasswordChange: true,
              createdAt: at,
              updatedAt: at,
              ...EMPTY_PROFILE,
              ...cred,
            };
          await c2.release();
          c2 = null;
          await transaction(async (conn, accounts) => {
            const [n] = await query(
              conn,
              "SELECT COUNT(*) AS n FROM admin_accounts",
            );
            if (Number(n[0].n)) throw storageError();
            await insertRow(conn, owner);
            await query(
              conn,
              "UPDATE admin_account_counters SET next_uid=2 WHERE counter_id=1",
            );
            accounts.set(owner.id, owner);
            return { nextUid: 2, value: null };
          });
          return;
        } finally {
          c2?.release();
        }
        if (confirmedInitialOwner) {
          const ownerId = state.byUid.get(1),
            owner = ownerId && state.byId.get(ownerId);
          if (
            owner?.username === confirmedInitialOwner &&
            owner.role === "owner" &&
            owner.credentialVersion === 1 &&
            owner.needsPasswordChange
          )
            await transaction(async (conn, accounts, next) => {
              const account = accounts.get(owner.id);
              const updated = {
                ...account,
                needsPasswordChange: false,
                updatedAt: timestamp(),
              };
              await updateRow(conn, updated);
              accounts.set(updated.id, updated);
              return { nextUid: next, value: null };
            }, { lockCounter: false });
        }
      })().finally(() => (initializing = undefined));
    await initializing;
  }
  function lookup(id) {
    return loaded().byId.get(id);
  }
  function get(id) {
    const a = lookup(id);
    return a ? identity(a) : null;
  }
  function findIdByUid(uid) {
    if (!Number.isSafeInteger(uid) || uid < 1) return null;
    return loaded().byUid.get(uid) ?? null;
  }
  function getProfile(id) {
    const a = lookup(id);
    return a ? profile(a) : null;
  }
  function list(actorId) {
    const { byId } = loaded();
    const actor = byId.get(actorId);
    if (actor?.role !== "owner" && actor?.role !== "admin") throw forbidden();
    return [...byId.values()].map(identity);
  }
  async function authenticate(username, password) {
    beginRead();
    try {
      const valid = validPasswordInput(password);
      let a;
      if (valid && validUsername(username)) {
        const p = await getPool();
        try {
          const [rs] = await query(
            p,
            "SELECT id,uid,payload FROM admin_accounts WHERE username_idx=?",
            [crypt.index("username", username.toLowerCase())],
          );
          if (rs.length) a = accountFromRow(rs[0], crypt);
        } catch {
          throw storageError();
        }
      }
      const dummy = {
        salt: randomBytes(32).toString("hex"),
        hash: randomBytes(32).toString("hex"),
      };
      const matches = await verifyPassword(a ?? dummy, valid ? password : "");
      if (!a || !matches) return null;
      let fresh;
      try {
        [fresh] = await (
          await getPool()
        ).execute("SELECT payload FROM admin_accounts WHERE id=?", [a.id]);
      } catch {
        throw storageError();
      }
      if (!fresh.length) return null;
      const current = crypt.decrypt(fresh[0].payload);
      if (current.credentialVersion !== a.credentialVersion) return null;
      return identity(a);
    } finally {
      endRead();
    }
  }
  async function exportSnapshot() {
    await initialize();
    return serialize(() => {
      const { byId, nextUid } = loaded();
      const accounts = [...byId.values()]
        .sort((left, right) => left.uid - right.uid)
        .map((account) => ({ ...account }));
      return { version: VERSION, nextUid, accounts };
    });
  }
  async function mutate(fn, options = { lockCounter: false }) {
    return serialize(() =>
      transaction(async (conn, byId, nextUid) => {
        const value = await fn(conn, byId, nextUid);
        return {
          nextUid: value?.nextUid ?? nextUid,
          value: value?.result ?? value,
        };
      }, options),
    );
  }
  async function addAccount(
    username,
    password,
    role,
    fields,
    needsChange,
    ownerOnlyActor,
  ) {
    checkUsername(username);
    checkNewPassword(password);
    checkRole(role);
    const normalized = profileFields(fields);
    return mutate(async (conn, byId, next) => {
      if (ownerOnlyActor && byId.get(ownerOnlyActor)?.role !== "owner")
        throw forbidden();
      if (next >= Number.MAX_SAFE_INTEGER) throw storageError();
      await assertUsernameAvailable(conn, username);
      await assertNicknameAvailable(conn, normalized.nickname);
      const a = {
        id: randomUUID(),
        uid: next,
        username,
        role,
        credentialVersion: 1,
        needsPasswordChange: needsChange,
        createdAt: timestamp(),
        updatedAt: timestamp(),
        ...normalized,
        ...(await newCredential(password)),
      };
      await insertRow(conn, a);
      await query(
        conn,
        "UPDATE admin_account_counters SET next_uid=? WHERE counter_id=1",
        [next + 1],
      );
      byId.set(a.id, a);
      return {
        result:
          role === "user" && fields !== EMPTY_PROFILE
            ? profile(a)
            : identity(a),
        nextUid: next + 1,
      };
    }, { lockCounter: true });
  }
  function create(actor, input) {
    const { username, password, role = "user" } = input ?? {};
    return addAccount(username, password, role, EMPTY_PROFILE, true, actor);
  }
  function register(input) {
    const { username, password, nickname, email, avatar } = input ?? {};
    return addAccount(
      username,
      password,
      "user",
      { nickname, email, avatar },
      false,
    );
  }
  function updateProfile(id, patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch))
      throw new ContentError(400, "资料格式有误");
    if (Object.keys(patch).some((k) => !PROFILE_KEYS.has(k)))
      throw new ContentError(400, "只能修改昵称、邮箱或头像");
    return mutate(async (conn, byId, next) => {
      const a = byId.get(id);
      if (!a) throw new ContentError(401, "请先登录后台");
      const fields = profileFields(patch, a);
      if (nicknameKey(fields.nickname) !== nicknameKey(a.nickname))
        await assertNicknameAvailable(conn, fields.nickname, id);
      if (
        fields.nickname === a.nickname &&
        fields.email === a.email &&
        fields.avatar === a.avatar
      )
        return { result: profile(a), nextUid: next };
      const updated = { ...a, ...fields, updatedAt: timestamp() };
      await updateRow(conn, updated);
      byId.set(id, updated);
      return { result: profile(updated), nextUid: next };
    });
  }
  function setRole(actorId, targetId, role) {
    return mutate(async (conn, byId, next) => {
      const actor = byId.get(actorId);
      if (actor?.role !== "owner" && actor?.role !== "admin") throw forbidden();
      checkRole(role);
      const target = byId.get(targetId);
      if (!target) throw new ContentError(404, "账号不存在");
      if (
        actor.role === "admin" &&
        (target.id === actor.id ||
          !LIMITED_ROLES.has(target.role) ||
          !LIMITED_ROLES.has(role))
      )
        throw forbidden();
      if (target.role === role)
        return { result: identity(target), nextUid: next };
      if (
        target.role === "owner" &&
        ![...byId.values()].some((a) => a.id !== targetId && a.role === "owner")
      )
        throw new ContentError(409, "至少保留一个所有者");
      const a = { ...target, role, updatedAt: timestamp() };
      await updateRow(conn, a);
      byId.set(targetId, a);
      return { result: identity(a), nextUid: next };
    });
  }
  function ownerTarget(byId, actorId, targetId) {
    if (byId.get(actorId)?.role !== "owner" || actorId === targetId)
      throw forbidden();
    const t = byId.get(targetId);
    if (!t) throw new ContentError(404, "账号不存在");
    return t;
  }
  async function rotate(conn, byId, a, password, needs) {
    if (a.credentialVersion === Number.MAX_SAFE_INTEGER) throw storageError();
    const updated = {
      ...a,
      ...(await newCredential(password)),
      updatedAt: timestamp(),
      credentialVersion: a.credentialVersion + 1,
      needsPasswordChange: needs,
    };
    await updateRow(conn, updated);
    byId.set(a.id, updated);
    return identity(updated);
  }
  function resetPassword(actorId, targetId) {
    return mutate(async (conn, byId, next) => {
      const t = ownerTarget(byId, actorId, targetId),
        temp = Array.from(
          { length: 24 },
          () => PASSWORD_LETTERS[randomInt(52)],
        ).join("");
      return {
        result: {
          account: await rotate(conn, byId, t, temp, true),
          temporaryPassword: temp,
        },
        nextUid: next,
      };
    });
  }
  function changePassword(actorId, current, newPass) {
    return mutate(async (conn, byId, next) => {
      const a = byId.get(actorId);
      if (!a) throw new ContentError(401, "请先登录后台");
      checkNewPassword(newPass);
      if (!validPasswordInput(current) || !(await verifyPassword(a, current)))
        throw new ContentError(400, "当前密码不正确");
      if (newPass === current)
        throw new ContentError(400, "新密码不能与当前密码相同");
      return {
        result: await rotate(conn, byId, a, newPass, false),
        nextUid: next,
      };
    });
  }
  function deleteAccount(actorId, targetId, confirm) {
    return mutate(async (conn, byId, next) => {
      const t = ownerTarget(byId, actorId, targetId);
      if (confirm !== t.username)
        throw new ContentError(400, "确认用户名与目标账号不一致");
      await query(conn, "DELETE FROM admin_accounts WHERE id=?", [targetId]);
      byId.delete(targetId);
      return { result: { uid: t.uid }, nextUid: next };
    });
  }
  async function importSnapshot(snapshot) {
    if (
      !Array.isArray(snapshot?.accounts) ||
      snapshot.version !== VERSION ||
      !Number.isSafeInteger(snapshot.nextUid)
    )
      throw storageError();
    return serialize(() =>
      transaction(async (conn, accounts) => {
        const [existing] = await query(
          conn,
          "SELECT COUNT(*) AS n FROM admin_accounts",
        );
        if (Number(existing[0].n))
          throw new ContentError(409, "目标账号表非空");
        const incoming = snapshot.accounts;
        if (!incoming.length) throw storageError();
        const ids = new Set(),
          uids = new Set(),
          users = new Set();
        let max = 0;
        for (const a of incoming) {
          if (
            !a ||
            !ID.test(a.id) ||
            !validUsername(a.username) ||
            !ROLES.has(a.role) ||
            !HEX_32.test(a.salt) ||
            !HEX_32.test(a.hash) ||
            !Number.isSafeInteger(a.uid) ||
            a.uid < 1 ||
            a.uid >= Number.MAX_SAFE_INTEGER ||
            !Number.isSafeInteger(a.credentialVersion) ||
            a.credentialVersion < 1 ||
            typeof a.needsPasswordChange !== "boolean" ||
            !timestampIsValid(a.createdAt) ||
            !timestampIsValid(a.updatedAt)
          )
            throw storageError();
          const f = profileFields(a),
            u = a.username.toLowerCase();
          if (ids.has(a.id) || uids.has(a.uid))
            throw new ContentError(409, "账号 ID 或 UID 重复");
          if (users.has(u))
            throw new ContentError(409, "用户名已被使用");
          ids.add(a.id);
          uids.add(a.uid);
          users.add(u);
          max = Math.max(max, a.uid);
          const full = { ...a, ...f };
          await insertRow(conn, full);
          accounts.set(full.id, full);
        }
        if (
          !incoming.some((a) => a.role === "owner") ||
          snapshot.nextUid <= max
        )
          throw storageError();
        await query(
          conn,
          "UPDATE admin_account_counters SET next_uid=? WHERE counter_id=1",
          [snapshot.nextUid],
        );
        return {
          nextUid: snapshot.nextUid,
          value: { imported: incoming.length },
        };
      }, { lockCounter: true }),
    );
  }
  return {
    initialize,
    close,
    authenticate,
    get,
    findIdByUid,
    getProfile,
    list,
    exportSnapshot,
    create,
    register,
    updateProfile,
    setRole,
    changePassword,
    resetPassword,
    deleteAccount,
    importSnapshot,
  };
}
module.exports = {
  createAdminAccountsMysql,
  createAdminAccountsMySQL: createAdminAccountsMysql,
  makeCrypto,
};
