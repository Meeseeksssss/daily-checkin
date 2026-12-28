// 每日打卡 · Daily Check-in PWA
// Pure vanilla ES module — offline-first + GitHub Private Repo cloud sync

const STORAGE_KEYS = {
  STATE: 'daily_checkin_state_v1',
  SYNC: 'daily_checkin_sync_v1',
  THEME: 'daily_checkin_theme_v1',
  UI_STYLE: 'daily_checkin_ui_style_v1'
};

const DEFAULT_SYNC_CONFIG = {
  owner: 'Meeseeksssss',
  repo: 'daily-checkin-data',
  token: ''
};

const EMOJI_PRESETS = [
  '✨', '🔥', '🏃', '📚', '💧', '🧘', '💪', '😴',
  '✍️', '🎯', '🥗', '🎸', '💻', '🌅', '🧠', '✅'
];

const COLOR_PRESETS = [
  { hex: '#34C759', name: '翠绿' },
  { hex: '#007AFF', name: '蔚蓝' },
  { hex: '#FF9500', name: '活力橙' },
  { hex: '#AF52DE', name: '紫罗兰' },
  { hex: '#FF2D55', name: '玫红' },
  { hex: '#30B0C7', name: '青蓝' }
];

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

// ---------- Date Helpers (Local timezone, DST-safe) ----------

function todayKey() {
  const d = new Date();
  return formatYMD(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function formatYMD(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return { y, m, d };
}

function addDays(key, delta) {
  const { y, m, d } = parseDateKey(key);
  const utc = new Date(Date.UTC(y, m - 1, d + delta));
  return formatYMD(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

function getMondayIndex(key) {
  // Monday = 0, ..., Sunday = 6
  const { y, m, d } = parseDateKey(key);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (dow + 6) % 7;
}

function formatDisplayDate(key) {
  const { y, m, d } = parseDateKey(key);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${y}年${m}月${d}日 · ${WEEKDAYS_ZH[dow]}`;
}

function hexToRgb(hex) {
  const clean = (hex || '#34C759').replace('#', '');
  const n = parseInt(clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean, 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

// ---------- UTF-8 Safe Base64 ----------

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const clean = (b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// ---------- State Management ----------

function createDefaultState() {
  return {
    habits: [
      {
        id: 'daily',
        name: '每日打卡',
        emoji: '✨',
        color: '#34C759',
        createdAt: todayKey()
      }
    ],
    activeHabitId: 'daily',
    // records[habitId][YYYY-MM-DD] = { checkedAt?: string, note?: string, sha?: string }
    records: { daily: {} },
    habitsSha: null,
    pendingOps: [],
    lastSyncedAt: null
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.STATE);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    const fallback = createDefaultState();
    const merged = {
      ...fallback,
      ...parsed,
      habits: Array.isArray(parsed.habits) && parsed.habits.length ? parsed.habits : fallback.habits,
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
      pendingOps: Array.isArray(parsed.pendingOps) ? parsed.pendingOps : []
    };
    if (!merged.habits.some((h) => h.id === merged.activeHabitId)) {
      merged.activeHabitId = merged.habits[0].id;
    }
    return merged;
  } catch {
    return createDefaultState();
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEYS.STATE, JSON.stringify(state));
}

function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SYNC);
    if (!raw) return { ...DEFAULT_SYNC_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      owner: (parsed.owner || DEFAULT_SYNC_CONFIG.owner).trim(),
      repo: (parsed.repo || DEFAULT_SYNC_CONFIG.repo).trim(),
      token: (parsed.token || '').trim()
    };
  } catch {
    return { ...DEFAULT_SYNC_CONFIG };
  }
}

function saveSyncConfig() {
  localStorage.setItem(STORAGE_KEYS.SYNC, JSON.stringify(syncConfig));
}

let state = loadState();
let syncConfig = loadSyncConfig();
let syncStatus = syncConfig.token ? 'idle' : 'local'; // 'local' | 'idle' | 'syncing' | 'synced' | 'error'
let lastSyncError = '';
let isSyncing = false;
let lastVisibleSyncMs = 0;

const nowParts = parseDateKey(todayKey());
let viewYear = nowParts.y;
let viewMonth = nowParts.m;

let editingHabitId = null;
let selectedEmoji = EMOJI_PRESETS[0];
let selectedColor = COLOR_PRESETS[0].hex;
let activeDayKey = null;

function getActiveHabit() {
  return state.habits.find((h) => h.id === state.activeHabitId) || state.habits[0];
}

function getHabitRecords(habitId) {
  if (!state.records[habitId]) state.records[habitId] = {};
  return state.records[habitId];
}

// ---------- Streak & Stats Math ----------

function computeStats(recordMap) {
  const today = todayKey();
  const dates = Object.keys(recordMap || {}).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= today).sort();
  const dateSet = new Set(dates);
  const total = dates.length;
  const checkedToday = dateSet.has(today);

  // Current streak: counts backward from today if checked today, else from yesterday
  let currentStreak = 0;
  let cursor = checkedToday ? today : addDays(today, -1);
  while (dateSet.has(cursor)) {
    currentStreak++;
    cursor = addDays(cursor, -1);
  }

  // Best streak
  let bestStreak = 0;
  let run = 0;
  let prev = null;
  for (const d of dates) {
    if (prev && addDays(prev, 1) === d) {
      run++;
    } else {
      run = 1;
    }
    if (run > bestStreak) bestStreak = run;
    prev = d;
  }

  // Current month completion rate (up to today)
  const { y, m, d: dayOfMonth } = parseDateKey(today);
  const monthPrefix = `${y}-${String(m).padStart(2, '0')}-`;
  const monthCount = dates.filter((k) => k.startsWith(monthPrefix)).length;
  const monthRate = dayOfMonth > 0 ? Math.round((monthCount / dayOfMonth) * 100) : 0;

  return { total, checkedToday, currentStreak, bestStreak, monthCount, monthRate };
}

// ---------- GitHub Private Repo Sync Engine ----------

function isCloudConfigured() {
  return Boolean(syncConfig.owner && syncConfig.repo && syncConfig.token);
}

async function ghFetch(path, options = {}) {
  const url = `https://api.github.com/repos/${encodeURIComponent(syncConfig.owner)}/${encodeURIComponent(syncConfig.repo)}${path}`;
  const headers = {
    Authorization: `Bearer ${syncConfig.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(options.body ? { 'Content-Type': 'application/json' } : {})
  };
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store'
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    const err = new Error(data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function ghGetFileSha(filePath) {
  try {
    const data = await ghFetch(`/contents/${filePath}?t=${Date.now()}`);
    return data?.sha || null;
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

async function ghPutCheckin(habitId, dateKey, note = '', existingSha = null) {
  const filePath = `logs/${habitId}/${dateKey}.json`;
  const payload = {
    checkedAt: new Date().toISOString(),
    note: note || ''
  };
  const content = utf8ToBase64(JSON.stringify(payload, null, 2));
  const body = {
    message: `checkin: ${habitId} ${dateKey}`,
    content,
    ...(existingSha ? { sha: existingSha } : {})
  };

  try {
    const res = await ghFetch(`/contents/${filePath}`, { method: 'PUT', body });
    return res?.content?.sha || null;
  } catch (err) {
    if (err.status === 409 || err.status === 422) {
      const latestSha = await ghGetFileSha(filePath);
      const retryBody = {
        message: `checkin: ${habitId} ${dateKey}`,
        content,
        ...(latestSha ? { sha: latestSha } : {})
      };
      const res = await ghFetch(`/contents/${filePath}`, { method: 'PUT', body: retryBody });
      return res?.content?.sha || null;
    }
    throw err;
  }
}

async function ghDeleteCheckin(habitId, dateKey, existingSha = null) {
  const filePath = `logs/${habitId}/${dateKey}.json`;
  const sha = existingSha || (await ghGetFileSha(filePath));
  if (!sha) return true;

  try {
    await ghFetch(`/contents/${filePath}`, {
      method: 'DELETE',
      body: { message: `uncheck: ${habitId} ${dateKey}`, sha }
    });
    return true;
  } catch (err) {
    if (err.status === 404) return true;
    if (err.status === 409 || err.status === 422) {
      const latestSha = await ghGetFileSha(filePath);
      if (!latestSha) return true;
      await ghFetch(`/contents/${filePath}`, {
        method: 'DELETE',
        body: { message: `uncheck: ${habitId} ${dateKey}`, sha: latestSha }
      });
      return true;
    }
    throw err;
  }
}

async function ghFetchDayDetail(habitId, dateKey) {
  const filePath = `logs/${habitId}/${dateKey}.json`;
  try {
    const res = await ghFetch(`/contents/${filePath}?t=${Date.now()}`);
    const decoded = res?.content ? base64ToUtf8(res.content) : '{}';
    let parsed = {};
    try {
      parsed = JSON.parse(decoded);
    } catch {
      parsed = {};
    }
    return {
      sha: res.sha,
      note: typeof parsed.note === 'string' ? parsed.note : '',
      checkedAt: parsed.checkedAt || null
    };
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

async function ghSaveHabits() {
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    habits: state.habits
  };
  const content = utf8ToBase64(JSON.stringify(payload, null, 2));
  const sha = state.habitsSha || (await ghGetFileSha('habits.json'));

  try {
    const res = await ghFetch('/contents/habits.json', {
      method: 'PUT',
      body: {
        message: 'update habits',
        content,
        ...(sha ? { sha } : {})
      }
    });
    state.habitsSha = res?.content?.sha || null;
  } catch (err) {
    if (err.status === 409 || err.status === 422) {
      const latestSha = await ghGetFileSha('habits.json');
      const res = await ghFetch('/contents/habits.json', {
        method: 'PUT',
        body: {
          message: 'update habits',
          content,
          ...(latestSha ? { sha: latestSha } : {})
        }
      });
      state.habitsSha = res?.content?.sha || null;
    } else {
      throw err;
    }
  }
  saveState();
}

function enqueueOp(op) {
  // Coalesce duplicate ops for the same target
  state.pendingOps = state.pendingOps.filter((item) => {
    if (op.type === 'habits') return item.type !== 'habits';
    return !(item.habitId === op.habitId && item.dateKey === op.dateKey && item.type !== 'habits');
  });
  state.pendingOps.push({ ...op, ts: Date.now() });
  saveState();
}

async function flushPendingOps() {
  if (!isCloudConfigured() || !state.pendingOps.length) return;
  const remaining = [];
  for (const op of state.pendingOps) {
    try {
      if (op.type === 'put') {
        const rec = getHabitRecords(op.habitId)[op.dateKey];
        const sha = await ghPutCheckin(op.habitId, op.dateKey, op.note || rec?.note || '', rec?.sha || null);
        if (getHabitRecords(op.habitId)[op.dateKey]) {
          getHabitRecords(op.habitId)[op.dateKey].sha = sha;
        }
      } else if (op.type === 'delete') {
        await ghDeleteCheckin(op.habitId, op.dateKey, op.sha || null);
      } else if (op.type === 'habits') {
        await ghSaveHabits();
      }
    } catch (err) {
      remaining.push(op);
      throw err;
    }
  }
  state.pendingOps = remaining;
  saveState();
}

async function syncAll({ silent = false, isFirstConnect = false } = {}) {
  if (!isCloudConfigured()) {
    syncStatus = 'local';
    renderSyncStatus();
    return false;
  }
  if (isSyncing) return false;

  isSyncing = true;
  syncStatus = 'syncing';
  lastSyncError = '';
  renderSyncStatus();
  $('btnRefresh').classList.add('spinning');

  try {
    // 1. Flush any offline queued edits first
    await flushPendingOps();

    // 2. Get latest main commit SHA (immune to CDN caching)
    const refData = await ghFetch(`/git/ref/heads/main?t=${Date.now()}`);
    const commitSha = refData?.object?.sha;
    if (!commitSha) throw new Error('未找到 main 分支');

    // 3. Fetch full repo tree in 1 API call
    const treeData = await ghFetch(`/git/trees/${commitSha}?recursive=1`);
    const tree = Array.isArray(treeData?.tree) ? treeData.tree : [];

    // 4. Load remote habits.json if present
    const habitsEntry = tree.find((item) => item.path === 'habits.json' && item.type === 'blob');
    let remoteHabits = null;
    if (habitsEntry) {
      const habitsFile = await ghFetch(`/contents/habits.json?ref=${commitSha}`);
      const parsedHabits = JSON.parse(base64ToUtf8(habitsFile.content));
      if (Array.isArray(parsedHabits?.habits) && parsedHabits.habits.length) {
        remoteHabits = parsedHabits.habits;
        state.habitsSha = habitsFile.sha;
      }
    }

    // 5. Parse all remote check-in files: logs/<habitId>/<YYYY-MM-DD>.json
    const remoteRecords = {};
    for (const item of tree) {
      if (item.type !== 'blob') continue;
      const match = /^logs\/([a-zA-Z0-9_-]+)\/(\d{4}-\d{2}-\d{2})\.json$/.exec(item.path);
      if (!match) continue;
      const [, hId, dKey] = match;
      if (!remoteRecords[hId]) remoteRecords[hId] = {};
      const existingLocal = state.records[hId]?.[dKey];
      remoteRecords[hId][dKey] = {
        sha: item.sha,
        note: existingLocal?.note || '',
        checkedAt: existingLocal?.checkedAt || null
      };
    }

    // 6. On first-time connect, preserve and upload any local-only records/habits
    if (isFirstConnect || !state.lastSyncedAt) {
      if (remoteHabits) {
        const mergedHabits = [...remoteHabits];
        for (const lh of state.habits) {
          if (!mergedHabits.some((rh) => rh.id === lh.id)) {
            mergedHabits.push(lh);
          }
        }
        state.habits = mergedHabits;
        if (mergedHabits.length !== remoteHabits.length) {
          await ghSaveHabits();
        }
      } else {
        await ghSaveHabits();
      }

      // Push local-only check-ins to GitHub so nothing made in Local Mode is lost
      for (const [hId, map] of Object.entries(state.records)) {
        for (const [dKey, rec] of Object.entries(map || {})) {
          if (!remoteRecords[hId]?.[dKey]) {
            const newSha = await ghPutCheckin(hId, dKey, rec?.note || '', null);
            if (!remoteRecords[hId]) remoteRecords[hId] = {};
            remoteRecords[hId][dKey] = { ...rec, sha: newSha };
          }
        }
      }
    } else if (remoteHabits) {
      state.habits = remoteHabits;
    }

    // Ensure any habit referenced in logs exists in habits list
    for (const hId of Object.keys(remoteRecords)) {
      if (!state.habits.some((h) => h.id === hId)) {
        state.habits.push({
          id: hId,
          name: hId === 'daily' ? '每日打卡' : hId,
          emoji: '✨',
          color: '#34C759',
          createdAt: todayKey()
        });
      }
    }

    state.records = remoteRecords;
    if (!state.habits.some((h) => h.id === state.activeHabitId)) {
      state.activeHabitId = state.habits[0].id;
    }
    state.lastSyncedAt = new Date().toISOString();
    saveState();

    syncStatus = 'synced';
    lastSyncError = '';
    renderAll();
    if (!silent) showToast('☁️ 已与 GitHub 同步完成');
    return true;
  } catch (err) {
    syncStatus = 'error';
    lastSyncError = formatSyncError(err);
    renderSyncStatus();
    if (!silent) showToast(`同步失败：${lastSyncError}`);
    return false;
  } finally {
    isSyncing = false;
    $('btnRefresh').classList.remove('spinning');
  }
}

function formatSyncError(err) {
  if (!err) return '网络错误';
  if (err.status === 401) return 'Token 无效或已过期';
  if (err.status === 403) return '权限不足（需 Contents: Read and write）';
  if (err.status === 404) return '找不到仓库或未授权该仓库';
  return err.message || '连接失败';
}

// ---------- Check-in / Uncheck Actions ----------

async function setDayChecked(habitId, dateKey, shouldCheck, note = null) {
  const map = getHabitRecords(habitId);
  const prev = map[dateKey] ? { ...map[dateKey] } : null;

  if (shouldCheck) {
    const finalNote = note !== null ? note : (prev?.note || '');
    map[dateKey] = {
      checkedAt: prev?.checkedAt || new Date().toISOString(),
      note: finalNote,
      sha: prev?.sha || null
    };
    saveState();
    renderAll();

    if (isCloudConfigured()) {
      syncStatus = 'syncing';
      renderSyncStatus();
      try {
        const newSha = await ghPutCheckin(habitId, dateKey, finalNote, prev?.sha || null);
        if (map[dateKey]) map[dateKey].sha = newSha;
        state.lastSyncedAt = new Date().toISOString();
        saveState();
        syncStatus = 'synced';
        renderSyncStatus();
      } catch (err) {
        enqueueOp({ type: 'put', habitId, dateKey, note: finalNote });
        syncStatus = 'error';
        lastSyncError = formatSyncError(err);
        renderSyncStatus();
        showToast('已先保存在本地，联网后自动同步');
      }
    }
  } else {
    delete map[dateKey];
    saveState();
    renderAll();

    if (isCloudConfigured()) {
      syncStatus = 'syncing';
      renderSyncStatus();
      try {
        await ghDeleteCheckin(habitId, dateKey, prev?.sha || null);
        state.lastSyncedAt = new Date().toISOString();
        saveState();
        syncStatus = 'synced';
        renderSyncStatus();
      } catch (err) {
        enqueueOp({ type: 'delete', habitId, dateKey, sha: prev?.sha || null });
        syncStatus = 'error';
        lastSyncError = formatSyncError(err);
        renderSyncStatus();
        showToast('已在本地取消，联网后自动同步');
      }
    }
  }
}

// ---------- DOM Helpers & Rendering ----------

const $ = (id) => document.getElementById(id);

function renderAll() {
  const habit = getActiveHabit();
  applyAccentColor(habit.color);
  renderHeader();
  renderSyncStatus();
  renderHabitPills();
  renderHero(habit);
  renderStats(habit);
  renderHeatmap(habit);
  renderCalendar(habit);
}

function applyAccentColor(hex) {
  document.documentElement.style.setProperty('--accent', hex);
  document.documentElement.style.setProperty('--accent-rgb', hexToRgb(hex));
}

function renderHeader() {
  $('todaySubtitle').textContent = formatDisplayDate(todayKey());
}

function renderSyncStatus() {
  const pill = $('syncStatusPill');
  const text = $('syncStatusText');
  pill.classList.remove('synced', 'syncing', 'error');

  if (!isCloudConfigured()) {
    text.textContent = '本地模式 · 开启同步';
    return;
  }
  if (syncStatus === 'syncing') {
    pill.classList.add('syncing');
    text.textContent = '同步中…';
  } else if (syncStatus === 'error') {
    pill.classList.add('error');
    text.textContent = state.pendingOps.length ? `待同步 (${state.pendingOps.length})` : '同步异常';
  } else {
    pill.classList.add('synced');
    text.textContent = '云端已同步';
  }
}

function renderHabitPills() {
  const container = $('habitPills');
  const today = todayKey();
  container.innerHTML = '';

  for (const h of state.habits) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'habit-pill' + (h.id === state.activeHabitId ? ' active' : '');
    const doneToday = Boolean(state.records[h.id]?.[today]);
    btn.innerHTML = `<span>${escapeHtml(h.emoji)}</span><span>${escapeHtml(h.name)}</span>${doneToday ? '<span class="pill-check">✓</span>' : ''}`;
    btn.addEventListener('click', () => {
      state.activeHabitId = h.id;
      saveState();
      renderAll();
    });
    container.appendChild(btn);
  }
}

function renderHero(habit) {
  const records = getHabitRecords(habit.id);
  const stats = computeStats(records);
  const todayRec = records[todayKey()];

  $('heroEmoji').textContent = habit.emoji;
  $('heroHabitName').textContent = habit.name;

  const btn = $('checkinBtn');
  btn.classList.toggle('checked', stats.checkedToday);
  btn.setAttribute('aria-pressed', String(stats.checkedToday));

  const banner = $('heroStreakBanner');
  const actions = $('heroCheckedActions');

  if (stats.checkedToday) {
    $('checkinBtnLabel').textContent = '今日已完成';
    $('heroHint').textContent = todayRec?.note ? `备注：${todayRec.note}` : '太棒了，今天又稳稳向前一步';
    banner.textContent = stats.currentStreak >= 2
      ? `🔥 已连续坚持 ${stats.currentStreak} 天`
      : '🎉 今日打卡已完成，明天继续！';
    banner.classList.add('highlight');
    actions.hidden = false;
    $('btnTodayNote').textContent = todayRec?.note ? '📝 修改今日备注' : '📝 写一句今日备注';
  } else {
    $('checkinBtnLabel').textContent = '点我打卡';
    $('heroHint').textContent = '轻点下方按钮，一键完成今日打卡';
    if (stats.currentStreak > 0) {
      banner.textContent = `已连续 ${stats.currentStreak} 天 · 今天打卡可延续到 ${stats.currentStreak + 1} 天`;
      banner.classList.add('highlight');
    } else {
      banner.textContent = '万事开头难，点一下就开始了';
      banner.classList.remove('highlight');
    }
    actions.hidden = true;
  }
}

function renderStats(habit) {
  const stats = computeStats(getHabitRecords(habit.id));
  $('statCurrentStreak').textContent = stats.currentStreak;
  $('statBestStreak').textContent = stats.bestStreak;
  $('statMonthRate').textContent = `${stats.monthRate}%`;
  $('statMonthCount').textContent = `${stats.monthCount}天`;
  $('statTotal').textContent = stats.total;
}

function renderHeatmap(habit) {
  const records = getHabitRecords(habit.id);
  const today = todayKey();
  const todayMonIdx = getMondayIndex(today); // 0..6
  const endOfThisWeek = addDays(today, 6 - todayMonIdx); // Sunday of current week
  const weeks = 16;
  const startDate = addDays(endOfThisWeek, -(weeks * 7 - 1));

  const grid = $('heatmapGrid');
  const monthsRow = $('heatmapMonths');
  grid.innerHTML = '';
  monthsRow.innerHTML = '';

  let lastMonthShown = -1;
  for (let w = 0; w < weeks; w++) {
    const colStartKey = addDays(startDate, w * 7);
    const { m } = parseDateKey(colStartKey);
    const labelSpan = document.createElement('span');
    if (m !== lastMonthShown) {
      labelSpan.textContent = `${m}月`;
      lastMonthShown = m;
    }
    monthsRow.appendChild(labelSpan);

    for (let r = 0; r < 7; r++) {
      const key = addDays(startDate, w * 7 + r);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'hm-cell';
      if (key > today) {
        cell.classList.add('future');
        cell.disabled = true;
      } else {
        if (records[key]) cell.classList.add('checked');
        if (key === today) cell.classList.add('today');
        cell.title = `${key}${records[key] ? ' · 已打卡' : ' · 未打卡'}`;
        cell.setAttribute('aria-label', cell.title);
        cell.addEventListener('click', () => openDaySheet(key));
      }
      grid.appendChild(cell);
    }
  }
}

function renderCalendar(habit) {
  const records = getHabitRecords(habit.id);
  const today = todayKey();
  const todayParts = parseDateKey(today);

  $('calMonthTitle').textContent = `${viewYear}年${viewMonth}月`;
  const isCurrentMonth = viewYear === todayParts.y && viewMonth === todayParts.m;
  $('btnNextMonth').disabled = isCurrentMonth;
  $('btnJumpToday').hidden = isCurrentMonth;

  const firstKey = formatYMD(viewYear, viewMonth, 1);
  const offset = getMondayIndex(firstKey);
  const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();

  const grid = $('calendarGrid');
  grid.innerHTML = '';

  for (let i = 0; i < offset; i++) {
    const empty = document.createElement('div');
    empty.className = 'cal-day empty';
    grid.appendChild(empty);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const key = formatYMD(viewYear, viewMonth, d);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cal-day';
    btn.textContent = String(d);

    if (key > today) {
      btn.classList.add('future');
      btn.disabled = true;
    } else {
      const rec = records[key];
      if (rec) btn.classList.add('checked');
      if (key === today) btn.classList.add('today');
      if (rec?.note) {
        const dot = document.createElement('span');
        dot.className = 'cal-note-dot';
        btn.appendChild(dot);
      }
      btn.addEventListener('click', () => openDaySheet(key));
    }
    grid.appendChild(btn);
  }
}

// ---------- Celebratory Confetti ----------

function burstConfetti(accentHex) {
  const canvas = $('confettiCanvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);

  const btnRect = $('checkinBtn').getBoundingClientRect();
  const originX = btnRect.left + btnRect.width / 2;
  const originY = btnRect.top + btnRect.height / 2;

  const palette = [accentHex, '#FFD60A', '#FF9F0A', '#32ADE6', '#FF375F', '#FFFFFF'];
  const particles = Array.from({ length: 42 }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 3.2 + Math.random() * 6.5;
    return {
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 3.2,
      size: 5 + Math.random() * 5,
      color: palette[Math.floor(Math.random() * palette.length)],
      rot: Math.random() * 360,
      vrot: (Math.random() - 0.5) * 14,
      life: 1
    };
  });

  function frame() {
    ctx.clearRect(0, 0, w, h);
    let alive = false;
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.985;
      p.rot += p.vrot;
      p.life -= 0.02;
      if (p.life > 0) {
        alive = true;
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
        ctx.restore();
      }
    }
    if (alive) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, w, h);
  }
  requestAnimationFrame(frame);
}

// ---------- Toast ----------

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

// ---------- Sheet Navigation ----------

const SHEETS = ['daySheet', 'habitSheet', 'settingsSheet', 'shortcutsSheet'];

function openSheet(id) {
  closeAllSheets();
  $('sheetBackdrop').hidden = false;
  $(id).hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeAllSheets() {
  $('sheetBackdrop').hidden = true;
  for (const id of SHEETS) $(id).hidden = true;
  document.body.style.overflow = '';
}

// ---------- Day Detail Sheet ----------

async function openDaySheet(dateKey) {
  const habit = getActiveHabit();
  activeDayKey = dateKey;
  const rec = getHabitRecords(habit.id)[dateKey];

  $('daySheetTitle').textContent = formatDisplayDate(dateKey);
  $('daySheetSub').textContent = `${habit.emoji} ${habit.name}`;
  updateDaySheetUI(Boolean(rec), rec?.note || '');
  openSheet('daySheet');

  // If cloud-synced and checked in, lazily pull latest note from GitHub
  if (rec && isCloudConfigured()) {
    try {
      const detail = await ghFetchDayDetail(habit.id, dateKey);
      if (detail && activeDayKey === dateKey) {
        rec.sha = detail.sha;
        rec.note = detail.note;
        rec.checkedAt = detail.checkedAt || rec.checkedAt;
        saveState();
        $('dayNoteInput').value = detail.note;
      }
    } catch {
      // Ignore lazy-note fetch errors
    }
  }
}

function updateDaySheetUI(isChecked, noteText) {
  const badge = $('dayStatusBadge');
  const toggleBtn = $('btnToggleDayCheck');
  const saveBtn = $('btnSaveDayNote');
  badge.textContent = isChecked ? '✅ 已打卡' : '○ 未打卡';
  badge.classList.toggle('checked', isChecked);
  toggleBtn.textContent = isChecked ? '取消打卡' : '补打这一天';
  toggleBtn.className = isChecked ? 'danger-btn compact-btn' : 'primary-btn compact-btn';
  $('dayNoteInput').value = noteText;
  saveBtn.textContent = isChecked ? '保存备注' : '保存备注并打卡';
}

// ---------- Habit Editor Sheet ----------

function openHabitSheet(habitToEdit = null) {
  editingHabitId = habitToEdit ? habitToEdit.id : null;
  $('habitSheetTitle').textContent = habitToEdit ? '编辑习惯' : '新建习惯';
  $('habitNameInput').value = habitToEdit ? habitToEdit.name : '';
  selectedEmoji = habitToEdit ? habitToEdit.emoji : EMOJI_PRESETS[0];
  selectedColor = habitToEdit ? habitToEdit.color : COLOR_PRESETS[0].hex;

  const deleteBtn = $('btnDeleteHabit');
  deleteBtn.hidden = !habitToEdit || state.habits.length <= 1;

  const idRow = $('habitIdHintRow');
  if (habitToEdit) {
    idRow.hidden = false;
    $('habitIdDisplay').textContent = habitToEdit.id;
  } else {
    idRow.hidden = true;
  }

  renderPickers();
  openSheet('habitSheet');
  setTimeout(() => $('habitNameInput').focus(), 200);
}

function renderPickers() {
  const ep = $('emojiPicker');
  ep.innerHTML = '';
  for (const em of EMOJI_PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emoji-opt' + (em === selectedEmoji ? ' selected' : '');
    b.textContent = em;
    b.addEventListener('click', () => {
      selectedEmoji = em;
      renderPickers();
    });
    ep.appendChild(b);
  }

  const cp = $('colorPicker');
  cp.innerHTML = '';
  for (const col of COLOR_PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'color-opt' + (col.hex === selectedColor ? ' selected' : '');
    b.style.background = col.hex;
    b.title = col.name;
    b.setAttribute('aria-label', col.name);
    b.addEventListener('click', () => {
      selectedColor = col.hex;
      renderPickers();
    });
    cp.appendChild(b);
  }
}

function generateHabitId(name) {
  const ascii = (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = ascii.length >= 2 ? ascii.slice(0, 18) : `habit-${state.habits.length + 1}`;
  let candidate = base;
  let i = 2;
  while (state.habits.some((h) => h.id === candidate)) {
    candidate = `${base}-${i++}`;
  }
  return candidate;
}

// ---------- Settings Sheet ----------

function openSettingsSheet() {
  $('syncOwnerInput').value = syncConfig.owner || DEFAULT_SYNC_CONFIG.owner;
  $('syncRepoInput').value = syncConfig.repo || DEFAULT_SYNC_CONFIG.repo;
  $('syncTokenInput').value = syncConfig.token || '';
  $('btnDisconnectSync').hidden = !isCloudConfigured();

  const diag = $('syncDiagText');
  if (lastSyncError) {
    diag.textContent = `上次同步出错：${lastSyncError}`;
  } else if (state.lastSyncedAt) {
    const t = new Date(state.lastSyncedAt);
    diag.textContent = `上次同步时间：${t.toLocaleString('zh-CN')}`;
  } else {
    diag.textContent = '尚未连接云端，目前所有记录保存在本机浏览器中。';
  }
  openSheet('settingsSheet');
}

// ---------- Shortcuts & Scriptable Helper Sheet ----------

function buildScriptableCode(habit, includeToken) {
  const owner = syncConfig.owner || DEFAULT_SYNC_CONFIG.owner;
  const repo = syncConfig.repo || DEFAULT_SYNC_CONFIG.repo;
  const tokenVal = includeToken && syncConfig.token ? syncConfig.token : '在这里填入你的_GitHub_Token';
  const pwaUrl = window.location.origin + window.location.pathname;

  return [
    '// 每日打卡 · Scriptable iPhone 桌面小组件 (支持小号 / 中号)',
    '// 复制到 iOS Scriptable App 运行即可在桌面显示连续天数与热力图',
    `const GITHUB_TOKEN = ${JSON.stringify(tokenVal)};`,
    `const OWNER = ${JSON.stringify(owner)};`,
    `const REPO = ${JSON.stringify(repo)};`,
    `const HABIT_ID = ${JSON.stringify(habit.id)};`,
    `const HABIT_NAME = ${JSON.stringify(habit.name)};`,
    `const HABIT_EMOJI = ${JSON.stringify(habit.emoji)};`,
    `const ACCENT_HEX = ${JSON.stringify(habit.color)};`,
    '// 点击小组件时的动作：默认打开 PWA；如想点击直接触发快捷指令，可改成:',
    '// "shortcuts://run-shortcut?name=" + encodeURIComponent("每日打卡")',
    `const TAP_URL = ${JSON.stringify(pwaUrl)};`,
    '',
    'function formatYMD(y, m, d) {',
    '  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;',
    '}',
    'function todayKey() {',
    '  const d = new Date();',
    '  return formatYMD(d.getFullYear(), d.getMonth() + 1, d.getDate());',
    '}',
    'function addDays(key, delta) {',
    '  const [y, m, d] = key.split("-").map(Number);',
    '  const u = new Date(Date.UTC(y, m - 1, d + delta));',
    '  return formatYMD(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate());',
    '}',
    'function getMondayIndex(key) {',
    '  const [y, m, d] = key.split("-").map(Number);',
    '  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;',
    '}',
    '',
    'async function fetchDates() {',
    '  const fm = FileManager.local();',
    '  const cachePath = fm.joinPath(fm.documentsDirectory(), `checkin_cache_${HABIT_ID}.json`);',
    '  try {',
    '    const headers = {',
    '      Authorization: `Bearer ${GITHUB_TOKEN}`,',
    '      Accept: "application/vnd.github+json",',
    '      "X-GitHub-Api-Version": "2022-11-28"',
    '    };',
    '    const refReq = new Request(`https://api.github.com/repos/${OWNER}/${REPO}/git/ref/heads/main?t=${Date.now()}`);',
    '    refReq.headers = headers;',
    '    const refJson = await refReq.loadJSON();',
    '    const sha = refJson.object.sha;',
    '    const treeReq = new Request(`https://api.github.com/repos/${OWNER}/${REPO}/git/trees/${sha}?recursive=1`);',
    '    treeReq.headers = headers;',
    '    const treeJson = await treeReq.loadJSON();',
    '    const prefix = `logs/${HABIT_ID}/`;',
    '    const dates = (treeJson.tree || [])',
    '      .filter((x) => x.type === "blob" && x.path.startsWith(prefix) && x.path.endsWith(".json"))',
    '      .map((x) => x.path.slice(prefix.length, -5))',
    '      .sort();',
    '    fm.writeString(cachePath, JSON.stringify({ dates }));',
    '    return { dates, offline: false };',
    '  } catch (e) {',
    '    if (fm.fileExists(cachePath)) {',
    '      const cached = JSON.parse(fm.readString(cachePath));',
    '      return { dates: cached.dates || [], offline: true };',
    '    }',
    '    return { dates: [], offline: true, error: String(e) };',
    '  }',
    '}',
    '',
    'function calcStreak(dateSet, today) {',
    '  let s = 0;',
    '  let cur = dateSet.has(today) ? today : addDays(today, -1);',
    '  while (dateSet.has(cur)) { s++; cur = addDays(cur, -1); }',
    '  return s;',
    '}',
    '',
    'const { dates } = await fetchDates();',
    'const today = todayKey();',
    'const dateSet = new Set(dates);',
    'const doneToday = dateSet.has(today);',
    'const streak = calcStreak(dateSet, today);',
    '',
    'const bg = Color.dynamic(new Color("#FFFFFF"), new Color("#171920"));',
    'const textMain = Color.dynamic(new Color("#111827"), new Color("#F9FAFB"));',
    'const textSub = Color.dynamic(new Color("#6B7280"), new Color("#9CA3AF"));',
    'const emptyCell = Color.dynamic(new Color("#E5E7EB"), new Color("#262A36"));',
    'const accent = new Color(ACCENT_HEX);',
    '',
    'const w = new ListWidget();',
    'w.backgroundColor = bg;',
    'w.setPadding(14, 14, 14, 14);',
    'w.url = TAP_URL;',
    '',
    'const isMedium = config.widgetFamily === "medium" || config.widgetFamily === "large";',
    'if (!isMedium) {',
    '  const top = w.addStack();',
    '  top.centerAlignContent();',
    '  const title = top.addText(`${HABIT_EMOJI} ${HABIT_NAME}`);',
    '  title.font = Font.boldSystemFont(13);',
    '  title.textColor = textMain;',
    '  title.lineLimit = 1;',
    '  w.addSpacer(8);',
    '  const badge = w.addText(doneToday ? "✅ 今日已完成" : "○ 今日待打卡");',
    '  badge.font = Font.semiboldSystemFont(11.5);',
    '  badge.textColor = doneToday ? accent : textSub;',
    '  w.addSpacer();',
    '  const numRow = w.addStack();',
    '  numRow.bottomAlignContent();',
    '  const num = numRow.addText(String(streak));',
    '  num.font = Font.heavySystemFont(34);',
    '  num.textColor = textMain;',
    '  numRow.addSpacer(4);',
    '  const unit = numRow.addText("天连续");',
    '  unit.font = Font.mediumSystemFont(12);',
    '  unit.textColor = textSub;',
    '  w.addSpacer(8);',
    '  const dots = w.addStack();',
    '  dots.spacing = 6;',
    '  for (let i = 6; i >= 0; i--) {',
    '    const k = addDays(today, -i);',
    '    const dot = dots.addStack();',
    '    dot.size = new Size(12, 12);',
    '    dot.cornerRadius = 4;',
    '    dot.backgroundColor = dateSet.has(k) ? accent : emptyCell;',
    '  }',
    '} else {',
    '  const row = w.addStack();',
    '  row.layoutHorizontally();',
    '  row.centerAlignContent();',
    '  const left = row.addStack();',
    '  left.layoutVertically();',
    '  const title = left.addText(`${HABIT_EMOJI} ${HABIT_NAME}`);',
    '  title.font = Font.boldSystemFont(14);',
    '  title.textColor = textMain;',
    '  title.lineLimit = 1;',
    '  left.addSpacer(6);',
    '  const status = left.addText(doneToday ? "✅ 今日已完成" : "○ 今日待打卡");',
    '  status.font = Font.semiboldSystemFont(12);',
    '  status.textColor = doneToday ? accent : textSub;',
    '  left.addSpacer(10);',
    '  const numRow = left.addStack();',
    '  numRow.bottomAlignContent();',
    '  const num = numRow.addText(String(streak));',
    '  num.font = Font.heavySystemFont(32);',
    '  num.textColor = textMain;',
    '  numRow.addSpacer(4);',
    '  const unit = numRow.addText("天连续");',
    '  unit.font = Font.mediumSystemFont(12);',
    '  unit.textColor = textSub;',
    '  left.addSpacer(4);',
    '  const totalTxt = left.addText(`累计 ${dates.length} 次`);',
    '  totalTxt.font = Font.mediumSystemFont(11);',
    '  totalTxt.textColor = textSub;',
    '',
    '  row.addSpacer();',
    '',
    '  // 10-week GitHub-style heatmap',
    '  const weeks = 10;',
    '  const endSun = addDays(today, 6 - getMondayIndex(today));',
    '  const start = addDays(endSun, -(weeks * 7 - 1));',
    '  const grid = row.addStack();',
    '  grid.layoutHorizontally();',
    '  grid.spacing = 4;',
    '  for (let c = 0; c < weeks; c++) {',
    '    const col = grid.addStack();',
    '    col.layoutVertically();',
    '    col.spacing = 4;',
    '    for (let r = 0; r < 7; r++) {',
    '      const k = addDays(start, c * 7 + r);',
    '      const cell = col.addStack();',
    '      cell.size = new Size(12, 12);',
    '      cell.cornerRadius = 3;',
    '      if (k > today) cell.backgroundColor = new Color("#000000", 0);',
    '      else cell.backgroundColor = dateSet.has(k) ? accent : emptyCell;',
    '    }',
    '  }',
    '}',
    '',
    'if (config.runsInWidget) Script.setWidget(w);',
    'else await w.presentMedium();',
    'Script.complete();'
  ].join('\n');
}

function openShortcutsSheet() {
  const habit = getActiveHabit();
  const owner = syncConfig.owner || DEFAULT_SYNC_CONFIG.owner;
  const repo = syncConfig.repo || DEFAULT_SYNC_CONFIG.repo;

  $('shortcutsHabitSub').textContent = `当前习惯：${habit.emoji} ${habit.name}（ID: ${habit.id}）`;
  $('shortcutUrlPreview').textContent = `https://api.github.com/repos/${owner}/${repo}/contents/logs/${habit.id}/`;
  $('chkIncludeToken').checked = false;
  $('scriptablePreview').textContent = buildScriptableCode(habit, false);
  openSheet('shortcutsSheet');
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg);
  }
}

// ---------- Theme & UI Style Management ----------

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME);
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme, false);

  const urlUi = new URLSearchParams(window.location.search).get('ui');
  const savedStyle = localStorage.getItem(STORAGE_KEYS.UI_STYLE);
  const style = (urlUi === 'classic' || urlUi === 'glass')
    ? urlUi
    : (savedStyle === 'classic' || savedStyle === 'glass' ? savedStyle : 'glass');
  applyUiStyle(style, false);
}

function updateStatusBarColor() {
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  const ui = document.documentElement.getAttribute('data-ui') || 'glass';
  const color = ui === 'glass'
    ? (theme === 'dark' ? '#05070E' : '#EBF0F7')
    : (theme === 'dark' ? '#0B0C10' : '#F2F2F7');
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', color);
  });
}

function applyTheme(theme, persist = true) {
  document.documentElement.setAttribute('data-theme', theme);
  $('iconSun').style.display = theme === 'dark' ? 'none' : 'block';
  $('iconMoon').style.display = theme === 'dark' ? 'block' : 'none';
  if (persist) localStorage.setItem(STORAGE_KEYS.THEME, theme);
  updateStatusBarColor();
}

function applyUiStyle(style, persist = true) {
  const normalized = style === 'classic' ? 'classic' : 'glass';
  document.documentElement.setAttribute('data-ui', normalized);
  $('optStyleGlass').classList.toggle('active', normalized === 'glass');
  $('optStyleClassic').classList.toggle('active', normalized === 'classic');
  if (persist) localStorage.setItem(STORAGE_KEYS.UI_STYLE, normalized);
  updateStatusBarColor();
}

// ---------- Utility ----------

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Event Listeners ----------

function bindEvents() {
  // Big check-in button
  $('checkinBtn').addEventListener('click', () => {
    const habit = getActiveHabit();
    const today = todayKey();
    const alreadyDone = Boolean(getHabitRecords(habit.id)[today]);

    if (!alreadyDone) {
      if (navigator.vibrate) navigator.vibrate(25);
      burstConfetti(habit.color);
      setDayChecked(habit.id, today, true);
      showToast(`✅ ${habit.name} · 今日打卡成功！`);
    } else {
      openDaySheet(today);
    }
  });

  $('btnTodayNote').addEventListener('click', () => openDaySheet(todayKey()));

  // Top bar buttons
  $('syncStatusPill').addEventListener('click', openSettingsSheet);
  $('btnSettings').addEventListener('click', openSettingsSheet);
  $('btnShortcuts').addEventListener('click', openShortcutsSheet);
  $('btnRefresh').addEventListener('click', () => {
    if (!isCloudConfigured()) {
      openSettingsSheet();
    } else {
      syncAll({ silent: false });
    }
  });

  $('btnTheme').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark', true);
  });

  $('btnUiStyle').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-ui') || 'glass';
    const next = current === 'glass' ? 'classic' : 'glass';
    applyUiStyle(next, true);
    showToast(next === 'glass' ? '🫧 已切换为 Apple Liquid Glass' : '⬜ 已切换为经典原版');
  });

  document.querySelectorAll('[data-ui-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const choice = btn.dataset.uiChoice;
      applyUiStyle(choice, true);
      showToast(choice === 'glass' ? '🫧 已切换为 Apple Liquid Glass' : '⬜ 已切换为经典原版');
    });
  });

  // Habit create / edit
  $('btnAddHabit').addEventListener('click', () => openHabitSheet(null));
  $('btnEditHabit').addEventListener('click', () => openHabitSheet(getActiveHabit()));

  $('btnSaveHabit').addEventListener('click', async () => {
    const name = $('habitNameInput').value.trim();
    if (!name) {
      showToast('请先输入习惯名称');
      $('habitNameInput').focus();
      return;
    }
    if (editingHabitId) {
      const target = state.habits.find((h) => h.id === editingHabitId);
      if (target) {
        target.name = name;
        target.emoji = selectedEmoji;
        target.color = selectedColor;
      }
    } else {
      const id = generateHabitId(name);
      state.habits.push({
        id,
        name,
        emoji: selectedEmoji,
        color: selectedColor,
        createdAt: todayKey()
      });
      state.records[id] = {};
      state.activeHabitId = id;
    }
    saveState();
    closeAllSheets();
    renderAll();

    if (isCloudConfigured()) {
      try {
        await ghSaveHabits();
        showToast('已保存到云端');
      } catch {
        enqueueOp({ type: 'habits' });
        showToast('已保存到本地，稍后自动同步');
      }
    } else {
      showToast(editingHabitId ? '习惯已更新' : '新习惯已创建');
    }
  });

  $('btnDeleteHabit').addEventListener('click', async () => {
    if (!editingHabitId || state.habits.length <= 1) return;
    const target = state.habits.find((h) => h.id === editingHabitId);
    if (!confirm(`确定要删除「${target?.name || ''}」吗？（云端历史日志文件仍会保留在仓库里）`)) return;
    state.habits = state.habits.filter((h) => h.id !== editingHabitId);
    if (state.activeHabitId === editingHabitId) {
      state.activeHabitId = state.habits[0].id;
    }
    saveState();
    closeAllSheets();
    renderAll();
    if (isCloudConfigured()) {
      try {
        await ghSaveHabits();
      } catch {
        enqueueOp({ type: 'habits' });
      }
    }
    showToast('已删除习惯');
  });

  // Calendar navigation
  $('btnPrevMonth').addEventListener('click', () => {
    viewMonth--;
    if (viewMonth < 1) {
      viewMonth = 12;
      viewYear--;
    }
    renderCalendar(getActiveHabit());
  });

  $('btnNextMonth').addEventListener('click', () => {
    const t = parseDateKey(todayKey());
    if (viewYear === t.y && viewMonth === t.m) return;
    viewMonth++;
    if (viewMonth > 12) {
      viewMonth = 1;
      viewYear++;
    }
    renderCalendar(getActiveHabit());
  });

  $('btnJumpToday').addEventListener('click', () => {
    const t = parseDateKey(todayKey());
    viewYear = t.y;
    viewMonth = t.m;
    renderCalendar(getActiveHabit());
  });

  // Day Detail Sheet actions
  $('btnToggleDayCheck').addEventListener('click', async () => {
    if (!activeDayKey) return;
    const habit = getActiveHabit();
    const isChecked = Boolean(getHabitRecords(habit.id)[activeDayKey]);
    const note = $('dayNoteInput').value.trim();

    if (isChecked) {
      await setDayChecked(habit.id, activeDayKey, false);
      showToast('已取消该日打卡');
    } else {
      await setDayChecked(habit.id, activeDayKey, true, note);
      if (activeDayKey === todayKey()) burstConfetti(habit.color);
      showToast('✅ 补卡成功！');
    }
    closeAllSheets();
  });

  $('btnSaveDayNote').addEventListener('click', async () => {
    if (!activeDayKey) return;
    const habit = getActiveHabit();
    const note = $('dayNoteInput').value.trim();
    await setDayChecked(habit.id, activeDayKey, true, note);
    showToast('📝 已保存');
    closeAllSheets();
  });

  // Settings Sheet actions
  $('btnSaveSync').addEventListener('click', async () => {
    const owner = $('syncOwnerInput').value.trim();
    const repo = $('syncRepoInput').value.trim();
    const token = $('syncTokenInput').value.trim();
    if (!owner || !repo || !token) {
      showToast('请填写完整的用户名、仓库名和 Token');
      return;
    }
    const wasConfigured = isCloudConfigured();
    syncConfig = { owner, repo, token };
    saveSyncConfig();
    const ok = await syncAll({ silent: false, isFirstConnect: !wasConfigured });
    if (ok) closeAllSheets();
    else $('syncDiagText').textContent = `连接失败：${lastSyncError}`;
  });

  $('btnDisconnectSync').addEventListener('click', () => {
    syncConfig.token = '';
    saveSyncConfig();
    syncStatus = 'local';
    lastSyncError = '';
    renderSyncStatus();
    closeAllSheets();
    showToast('已断开云同步，本地记录已保留');
  });

  $('btnExportData').addEventListener('click', () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      habits: state.habits,
      records: state.records
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `daily-checkin-backup-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出 JSON 备份');
  });

  $('importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed.habits) || !parsed.records) {
        throw new Error('格式不正确');
      }
      state.habits = parsed.habits;
      state.records = parsed.records;
      state.activeHabitId = state.habits[0]?.id || 'daily';
      saveState();
      renderAll();
      closeAllSheets();
      showToast('导入成功！');
    } catch {
      showToast('导入失败：JSON 文件格式无效');
    } finally {
      e.target.value = '';
    }
  });

  // Shortcuts Sheet tabs & copy
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = true; p.classList.remove('active'); });
      btn.classList.add('active');
      const panel = $(btn.dataset.tab);
      panel.hidden = false;
      panel.classList.add('active');
    });
  });

  $('btnCopyShortcutUrl').addEventListener('click', () => {
    copyText($('shortcutUrlPreview').textContent, '已复制 URL 前缀');
  });

  $('chkIncludeToken').addEventListener('change', (e) => {
    const habit = getActiveHabit();
    $('scriptablePreview').textContent = buildScriptableCode(habit, e.target.checked);
  });

  $('btnCopyScriptable').addEventListener('click', () => {
    const habit = getActiveHabit();
    const code = buildScriptableCode(habit, $('chkIncludeToken').checked);
    copyText(code, '已复制 Scriptable 小组件代码');
  });

  // Sheet close handlers
  $('sheetBackdrop').addEventListener('click', closeAllSheets);
  document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
    btn.addEventListener('click', closeAllSheets);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllSheets();
  });

  // Auto-sync when switching back to the PWA (e.g. after running iOS Shortcut!)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderAll(); // Refresh date if midnight crossed
      const now = Date.now();
      if (isCloudConfigured() && now - lastVisibleSyncMs > 3000) {
        lastVisibleSyncMs = now;
        syncAll({ silent: true });
      }
    }
  });

  window.addEventListener('online', () => {
    if (isCloudConfigured()) syncAll({ silent: true });
  });
}

// ---------- Service Worker Registration ----------

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// ---------- Boot ----------

initTheme();
bindEvents();
renderAll();
registerSW();

if (isCloudConfigured()) {
  lastVisibleSyncMs = Date.now();
  syncAll({ silent: true });
}
