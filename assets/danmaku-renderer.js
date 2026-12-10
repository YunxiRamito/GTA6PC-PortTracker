(() => {
  'use strict';

  // Public message normalization, live bubble markup, and motion geometry.
  // No transport, session, input, or interaction bindings belong in this module.
  const MAX_CODE_POINTS = 60;
  const NICKNAME_LIMIT = 12;
  const RISING_MS = 7200;
  const FADE_OUT_MS = 1200;
  const STILL_VISIBLE_MS = 5500;
  const CHIP_EDGE = 8;
  const CHIP_GAP = 10;
  const BURST_GAP = 5;
  const MEMBER_COLORS = new Set(['default', 'mint', 'sky', 'rose', 'lemon', 'star-scout']);
  const STAFF_COLORS = new Map([
    ['owner', ['owner-red', 'admin-teal', 'moderator-teal', 'hatsune-green', 'gold', 'orange', 'kotori-red']],
    ['admin', ['admin-teal', 'gold', 'orange']],
    ['moderator', ['moderator-teal', 'orange']],
  ]);
  const SPONSOR_COLORS = new Set(['gold', 'hatsune-green', 'kotori-red']);
  const LIMITED_STYLE_COLORS = new Set(['vice-city-pink']);
  const SPONSOR_FOLLOW_COLORS = new Set(['default', ...MEMBER_COLORS, 'owner-red', 'admin-teal', 'moderator-teal', 'hatsune-green', 'gold', 'orange', 'kotori-red', 'vice-city-pink']);

  function nicknameUnits(value) {
    let units = 0;
    for (const character of value) units += character.codePointAt(0) <= 0x7f ? 1 : 2;
    return units;
  }

  function cleanNickname(value) {
    if (typeof value !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return null;
    const nickname = value.normalize('NFC').trim();
    return nicknameUnits(nickname) <= NICKNAME_LIMIT ? nickname : null;
  }

  function validGroupTag(value) {
    return Number.isInteger(value) && value >= 1 && value <= 8;
  }

  function limitText(value) {
    return Array.from(value).slice(0, MAX_CODE_POINTS).join('');
  }

  const fallback = (_key, label, args) => args
    ? label.replace(/\{(\w+)\}/g, (token, name) => args[name] ?? token) : label;

  function createRenderer(t = fallback) {
    const RANK_NAMES = new Map([
      ['owner', t('widgets.danmaku.roleOwner', '站长')],
      ['admin', t('widgets.danmaku.roleAdmin', '管理')],
      ['moderator', t('widgets.danmaku.roleModerator', '纪委')],
      ['sponsor', t('widgets.danmaku.roleContributor', '共创')],
      ['star-scout', t('widgets.danmaku.roleStarScout', '星探')],
      ['vice-city', t('widgets.danmaku.roleViceCity', '罪都')],
    ]);

    function validRankTag(value) {
      return value === 'none' || RANK_NAMES.has(value);
    }

    function parseItem(value) {
      if (!value || (typeof value.id !== 'string' && typeof value.id !== 'number') || typeof value.text !== 'string') return null;
      const id = String(value.id).trim();
      const isModeration = value.kind === 'moderation';
      const ai = value.kind === 'ai' && value.uid === 0 && value.nickname === '哦鲸鲸' && value.color === 'ai-blue';
      if (value.kind === 'ai' && !ai) return null;
      const text = (isModeration || ai ? Array.from(value.text).slice(0, 112).join('') : limitText(value.text)).trim();
      if (!id || !text) return null;
      const admin = !isModeration && !ai && value.admin === true;
      const staff = !isModeration && !ai && STAFF_COLORS.has(value.staff) ? value.staff : admin ? 'admin' : '';
      const member = !isModeration && !ai && value.member === true;
      const sponsor = member && value.sponsor === true;
      // Only the scheduler's two reserved identities are live-only.
      const scheduled = value.kind === undefined && admin && staff === 'moderator' && !member &&
        (value.nickname === '系统' || value.nickname === '系统消息');
      const anonymous = !ai && value.anonymous === true;
      const validRankTags = Array.isArray(value.rankTags) && new Set(value.rankTags).size === value.rankTags.length &&
        value.rankTags.every(tag => RANK_NAMES.has(tag));
      const rankTags = member && !anonymous && value.kind === undefined && validRankTags
        ? [...value.rankTags] : undefined;
      const canDisplayColor = MEMBER_COLORS.has(value.color) || STAFF_COLORS.get(staff)?.includes(value.color)
        || (sponsor && SPONSOR_COLORS.has(value.color)) || LIMITED_STYLE_COLORS.has(value.color);
      return {
        id, text, admin, anonymous, ai,
        ...(ai && { uid: 0 }),
        ...(ai && typeof value.page === 'string' && /^[a-z][a-z.-]{0,24}$/.test(value.page) && { page: value.page }),
        ...(ai && Array.isArray(value.citations) && value.citations.length > 0 && value.citations.length <= 5 &&
          { citations: value.citations.slice() }),
        ...(scheduled && { scheduled: true }),
        replyToId: window.PortTrackerDanmakuQuote?.normalizeReplyToId(value.replyTo, id),
        links: value.kind === undefined && text === value.text ? safeLinks(value.links, text) : [],
        createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
        moderation: isModeration,
        groupTag: !isModeration && !ai && validGroupTag(value.groupTag) ? value.groupTag : undefined,
        rankTag: member && !anonymous && value.kind === undefined && validRankTag(value.rankTag) ? value.rankTag : undefined,
        rankTags,
        sponsorTagFollowColor: member && value.sponsorTagFollowColor === true &&
          (Array.isArray(rankTags) ? rankTags.includes('sponsor') : value.rankTag === 'sponsor' || (value.rankTag === undefined && sponsor)),
        nickname: isModeration ? '' : scheduled || ai ? value.nickname : cleanNickname(value.nickname) ?? '',
        color: ai ? 'ai-blue' : !isModeration && canDisplayColor ? value.color
          : !isModeration && STAFF_COLORS.has(value.staff) ? STAFF_COLORS.get(staff)[0] : '',
        staff,
        member,
        sponsor,
        avatar: member && typeof value.avatar === 'string' && /^[a-f0-9]{32}$/.test(value.avatar) ? value.avatar : '',
        likes: !isModeration && Number.isSafeInteger(value.likes) && value.likes > 0 ? value.likes : 0,
      };
    }

    function visibleRankTags({ staff, sponsor, rankTag, rankTags }) {
      if (Array.isArray(rankTags)) return rankTags;
      if (rankTag === 'none') return [];
      if (rankTag !== undefined) return [rankTag];
      return [staff, sponsor && 'sponsor'].filter(Boolean);
    }

    function createRankBadge(rank, color) {
      const badge = document.createElement('span');
      badge.className = 'danmaku-rank';
      badge.dataset.rank = rank;
      if (rank === 'sponsor' && SPONSOR_FOLLOW_COLORS.has(color)) badge.dataset.color = color;
      badge.textContent = RANK_NAMES.get(rank);
      return badge;
    }

    function appendIdentity(line, item) {
      if (item.anonymous) return;
      const nickname = item.nickname || (item.member ? t('widgets.danmaku.anonymousMember', '用户') : item.admin ? t('widgets.danmaku.admin', '管理员') : t('widgets.danmaku.guest', '游客'));
      if (item.member || item.ai) {
        const avatar = document.createElement('span');
        avatar.className = 'danmaku-message-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = Array.from(nickname)[0];
        if (item.ai || item.avatar) {
          const image = document.createElement('img');
          image.alt = '';
          image.width = image.height = 18;
          image.decoding = 'async';
          image.hidden = true;
          image.addEventListener('load', () => { image.hidden = false; }, { once: true });
          image.src = item.ai ? '/GTA6PC-PortTracker/assets/ohjingjing-avatar.webp' : `/api/danmaku/avatar/${item.avatar}.png`;
          avatar.append(image);
        }
        line.append(avatar);
      }
      const name = document.createElement('span');
      name.className = 'danmaku-nickname';
      name.textContent = nickname;
      line.append(name);
      if (item.ai) {
        const badge = document.createElement('span');
        badge.className = 'danmaku-rank';
        badge.dataset.rank = 'ai';
        badge.textContent = t('widgets.danmaku.roleAiModerator', 'AI 纪委');
        line.append(badge);
        return;
      }
      line.append(...visibleRankTags(item).map(rank => createRankBadge(
        rank, rank === 'sponsor' && item.sponsorTagFollowColor ? item.color || 'default' : undefined,
      )));
    }

    function paintGroupTag(badge, groupTag) {
      if (validGroupTag(groupTag)) {
        badge.textContent = t('widgets.danmaku.groupNumber', '{group}群', { group: groupTag });
        badge.dataset.groupTag = String(groupTag);
      } else {
        delete badge.dataset.groupTag;
      }
    }

    function appendGroupTag(line, item) {
      if (!validGroupTag(item.groupTag)) return;
      const badge = document.createElement('span');
      badge.className = 'danmaku-group-tag';
      paintGroupTag(badge, item.groupTag);
      line.append(badge);
    }

    function safeLinks(value, text) {
      if (!Array.isArray(value) || value.length > 3) return [];
      let end = 0;
      const links = [];
      for (const entry of value) {
        if (!entry || !Number.isInteger(entry.start) || !Number.isInteger(entry.end) || entry.start < end ||
            entry.end <= entry.start || entry.end > text.length || typeof entry.url !== 'string') return [];
        const label = text.slice(entry.start, entry.end);
        if (/[\s\p{Cc}\p{Cf}\\]/u.test(label)) return [];
        try {
          const url = new URL(entry.url);
          if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.href !== entry.url ||
              new URL(/^https?:\/\//i.test(label) ? label : `https://${label}`).href !== url.href) return [];
          links.push({ start: entry.start, end: entry.end, url: url.href });
          end = entry.end;
        } catch { return []; }
      }
      return links;
    }

    function appendMessageText(node, item) {
      if (!item.links?.length) { node.textContent = item.text; return; }
      let offset = 0;
      for (const link of item.links) {
        const anchor = document.createElement('a');
        anchor.className = 'danmaku-approved-link';
        anchor.href = link.url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer nofollow ugc';
        anchor.textContent = item.text.slice(link.start, link.end);
        anchor.title = t('widgets.danmaku.openLink', '在新窗口打开链接');
        node.append(item.text.slice(offset, link.start), anchor);
        offset = link.end;
      }
      node.append(item.text.slice(offset));
    }

    function createChip(item) {
      const chip = document.createElement('span');
      chip.className = 'danmaku-chip';
      chip.dataset.messageId = item.id;
      if (item.moderation) chip.dataset.moderation = 'true';
      if (item.admin) chip.dataset.admin = 'true';
      if (item.color) chip.dataset.color = item.color;
      let head = null;
      if (!item.moderation) {
        head = document.createElement('span');
        head.className = 'danmaku-message-head';
        appendIdentity(head, item);
        appendGroupTag(head, item);
        chip.append(head);
      }
      const message = document.createElement('span');
      message.className = 'danmaku-chip-text';
      appendMessageText(message, item);
      chip.append(message);
      if (item.replyToId) window.PortTrackerDanmakuQuote?.renderRelation(chip, item, message);
      return { chip, head };
    }

    return Object.freeze({ RANK_NAMES, validRankTag, parseItem, appendIdentity, appendGroupTag, paintGroupTag,
      createRankBadge, visibleRankTags, createChip, appendMessageText });
  }

  function measureChip(layer, chip, item, maxWidth, scale = 1) {
    chip.style.maxWidth = maxWidth + 'px';
    layer.append(chip);
    const bounds = chip.getBoundingClientRect();
    const width = bounds.width / scale;
    const height = bounds.height / scale;
    chip.remove();
    // Keep the measured border box stable if a web font loads during a flight.
    chip.style.width = width + 'px';
    chip.style.height = height + 'px';
    return { chip, item, width, height };
  }

  function createFlight(measured, geometry, motionTime, { direction = 0, burst = false, level = 0, maxY = Infinity, speed = 1 } = {}) {
    const rightmost = geometry.width - geometry.right - measured.width;
    const fanWidth = Math.max(0, Math.min(220, rightmost - CHIP_EDGE));
    const drift = fanWidth * .13;
    const targetX = direction < 0 ? rightmost - fanWidth : rightmost;
    const baseline = Math.max(0, geometry.baseline - measured.height);
    const lift = level * (measured.height + BURST_GAP);
    if (lift > baseline * .56) return;
    const nominalY = baseline - lift;
    const y = Math.min(nominalY, maxY);
    if (y < 0) return;
    const duration = burst ? Math.max(2800, .86 * RISING_MS * nominalY / geometry.baseline)
      : Math.max(3400, RISING_MS * nominalY / geometry.baseline);
    // Starting above a slow bubble shortens this flight without changing its speed.
    const remaining = nominalY > 0 ? y / nominalY : 1;
    return {
      ...measured,
      x: targetX - direction * drift,
      y,
      dx: direction * drift,
      dy: -y,
      start: motionTime,
      fadeInAt: motionTime,
      burst,
      duration: Math.max(1, duration * remaining) / speed,
    };
  }

  function overlapInterval(offset, velocity, size, otherSize, gap) {
    const low = -size - gap;
    const high = otherSize + gap;
    if (Math.abs(velocity) < 1e-9) {
      return offset > low && offset < high ? [-Infinity, Infinity] : null;
    }
    const a = (low - offset) / velocity;
    const b = (high - offset) / velocity;
    return [Math.min(a, b), Math.max(a, b)];
  }

  function pathsCollide(candidate, active, motionTime) {
    const elapsed = motionTime - active.start;
    const timeTogether = Math.min(candidate.duration, active.duration - elapsed);
    const xv = active.dx / active.duration;
    const yv = active.dy / active.duration;
    const gap = candidate.burst || active.burst ? BURST_GAP : CHIP_GAP;
    const x = overlapInterval(candidate.x - (active.x + xv * elapsed), candidate.dx / candidate.duration - xv, candidate.width, active.width, gap);
    const y = overlapInterval(candidate.y - (active.y + yv * elapsed), candidate.dy / candidate.duration - yv, candidate.height, active.height, gap);
    // Reserve the rectangles for the whole shared flight, including across a mode change.
    return x && y && Math.max(0, x[0], y[0]) < Math.min(timeTogether, x[1], y[1]);
  }

  function paintFlight(flight, motionTime, still = false) {
    const age = motionTime - flight.start;
    const frozen = flight.communityFrozen;
    const progress = still || frozen ? 0 : age / flight.duration;
    const fade = still || frozen ? 1 : Math.max(0, Math.min(1, (motionTime - flight.fadeInAt) / 260, (flight.duration - age) / FADE_OUT_MS));
    const x = frozen ? flight.communityFrozenX : flight.x + progress * flight.dx;
    const y = frozen ? flight.communityFrozenY : flight.y + progress * flight.dy;
    flight.chip.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
    flight.chip.style.opacity = String(fade * fade * (3 - 2 * fade));
  }

  window.PortTrackerDanmakuRenderer = Object.freeze({
    MAX_CODE_POINTS, NICKNAME_LIMIT, FADE_OUT_MS, STILL_VISIBLE_MS, CHIP_EDGE, CHIP_GAP,
    MEMBER_COLORS, STAFF_COLORS, SPONSOR_COLORS, cleanNickname, nicknameUnits, validGroupTag, limitText,
    createRenderer, measureChip, createFlight, pathsCollide, paintFlight,
  });
})();
