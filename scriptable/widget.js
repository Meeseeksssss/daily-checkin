// 每日打卡 · Scriptable iPhone 桌面小组件 (支持小号 / 中号)
// 使用方法：
// 1. 在 App Store 免费下载 Scriptable
// 2. 点击右上角 + 新建脚本，将本文件全部代码粘贴进去
// 3. 把下面的 GITHUB_TOKEN 替换成你的 Fine-grained Token
// 4. 回到 iPhone 桌面长按 → + → 添加 Scriptable 小号或中号组件 → 长按组件选择本脚本

const GITHUB_TOKEN = "在这里填入你的_GitHub_Token";
const OWNER = "Meeseeksssss";
const REPO = "daily-checkin-data";
const HABIT_ID = "daily";
const HABIT_NAME = "每日打卡";
const HABIT_EMOJI = "✨";
const ACCENT_HEX = "#34C759";

// 点击小组件时的动作：
// 方式 A（默认）：打开 PWA 查看统计与备注
const TAP_URL = "https://meeseeksssss.github.io/daily-checkin/";
// 方式 B：如果你希望点小组件直接触发「每日打卡」快捷指令，把上面一行注释掉并取消下面一行注释：
// const TAP_URL = "shortcuts://run-shortcut?name=" + encodeURIComponent("每日打卡");

function formatYMD(y, m, d) {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function todayKey() {
  const d = new Date();
  return formatYMD(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function addDays(key, delta) {
  const [y, m, d] = key.split("-").map(Number);
  const u = new Date(Date.UTC(y, m - 1, d + delta));
  return formatYMD(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate());
}

function getMondayIndex(key) {
  const [y, m, d] = key.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

async function fetchDates() {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.documentsDirectory(), `checkin_cache_${HABIT_ID}.json`);

  try {
    const headers = {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };

    const refReq = new Request(
      `https://api.github.com/repos/${OWNER}/${REPO}/git/ref/heads/main?t=${Date.now()}`
    );
    refReq.headers = headers;
    const refJson = await refReq.loadJSON();
    const sha = refJson.object.sha;

    const treeReq = new Request(
      `https://api.github.com/repos/${OWNER}/${REPO}/git/trees/${sha}?recursive=1`
    );
    treeReq.headers = headers;
    const treeJson = await treeReq.loadJSON();

    const prefix = `logs/${HABIT_ID}/`;
    const dates = (treeJson.tree || [])
      .filter((x) => x.type === "blob" && x.path.startsWith(prefix) && x.path.endsWith(".json"))
      .map((x) => x.path.slice(prefix.length, -5))
      .sort();

    fm.writeString(cachePath, JSON.stringify({ dates }));
    return { dates, offline: false };
  } catch (e) {
    if (fm.fileExists(cachePath)) {
      const cached = JSON.parse(fm.readString(cachePath));
      return { dates: cached.dates || [], offline: true };
    }
    return { dates: [], offline: true, error: String(e) };
  }
}

function calcStreak(dateSet, today) {
  let streak = 0;
  let cur = dateSet.has(today) ? today : addDays(today, -1);
  while (dateSet.has(cur)) {
    streak++;
    cur = addDays(cur, -1);
  }
  return streak;
}

const { dates } = await fetchDates();
const today = todayKey();
const dateSet = new Set(dates);
const doneToday = dateSet.has(today);
const streak = calcStreak(dateSet, today);

const bg = Color.dynamic(new Color("#FFFFFF"), new Color("#171920"));
const textMain = Color.dynamic(new Color("#111827"), new Color("#F9FAFB"));
const textSub = Color.dynamic(new Color("#6B7280"), new Color("#9CA3AF"));
const emptyCell = Color.dynamic(new Color("#E5E7EB"), new Color("#262A36"));
const accent = new Color(ACCENT_HEX);

const w = new ListWidget();
w.backgroundColor = bg;
w.setPadding(14, 14, 14, 14);
w.url = TAP_URL;

const isMedium = config.widgetFamily === "medium" || config.widgetFamily === "large";

if (!isMedium) {
  // Small widget: habit title + today status + streak + last 7 days
  const top = w.addStack();
  top.centerAlignContent();
  const title = top.addText(`${HABIT_EMOJI} ${HABIT_NAME}`);
  title.font = Font.boldSystemFont(13);
  title.textColor = textMain;
  title.lineLimit = 1;

  w.addSpacer(8);

  const badge = w.addText(doneToday ? "✅ 今日已完成" : "○ 今日待打卡");
  badge.font = Font.semiboldSystemFont(11.5);
  badge.textColor = doneToday ? accent : textSub;

  w.addSpacer();

  const numRow = w.addStack();
  numRow.bottomAlignContent();
  const num = numRow.addText(String(streak));
  num.font = Font.heavySystemFont(34);
  num.textColor = textMain;
  numRow.addSpacer(4);
  const unit = numRow.addText("天连续");
  unit.font = Font.mediumSystemFont(12);
  unit.textColor = textSub;

  w.addSpacer(8);

  const dots = w.addStack();
  dots.spacing = 6;
  for (let i = 6; i >= 0; i--) {
    const k = addDays(today, -i);
    const dot = dots.addStack();
    dot.size = new Size(12, 12);
    dot.cornerRadius = 4;
    dot.backgroundColor = dateSet.has(k) ? accent : emptyCell;
  }
} else {
  // Medium widget: left stats + right 10-week heatmap
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();

  const left = row.addStack();
  left.layoutVertically();

  const title = left.addText(`${HABIT_EMOJI} ${HABIT_NAME}`);
  title.font = Font.boldSystemFont(14);
  title.textColor = textMain;
  title.lineLimit = 1;

  left.addSpacer(6);

  const status = left.addText(doneToday ? "✅ 今日已完成" : "○ 今日待打卡");
  status.font = Font.semiboldSystemFont(12);
  status.textColor = doneToday ? accent : textSub;

  left.addSpacer(10);

  const numRow = left.addStack();
  numRow.bottomAlignContent();
  const num = numRow.addText(String(streak));
  num.font = Font.heavySystemFont(32);
  num.textColor = textMain;
  numRow.addSpacer(4);
  const unit = numRow.addText("天连续");
  unit.font = Font.mediumSystemFont(12);
  unit.textColor = textSub;

  left.addSpacer(4);

  const totalTxt = left.addText(`累计 ${dates.length} 次`);
  totalTxt.font = Font.mediumSystemFont(11);
  totalTxt.textColor = textSub;

  row.addSpacer();

  // 10-week GitHub-style heatmap
  const weeks = 10;
  const endSun = addDays(today, 6 - getMondayIndex(today));
  const start = addDays(endSun, -(weeks * 7 - 1));

  const grid = row.addStack();
  grid.layoutHorizontally();
  grid.spacing = 4;

  for (let c = 0; c < weeks; c++) {
    const col = grid.addStack();
    col.layoutVertically();
    col.spacing = 4;
    for (let r = 0; r < 7; r++) {
      const k = addDays(start, c * 7 + r);
      const cell = col.addStack();
      cell.size = new Size(12, 12);
      cell.cornerRadius = 3;
      if (k > today) {
        cell.backgroundColor = new Color("#000000", 0);
      } else {
        cell.backgroundColor = dateSet.has(k) ? accent : emptyCell;
      }
    }
  }
}

if (config.runsInWidget) {
  Script.setWidget(w);
} else {
  await w.presentMedium();
}
Script.complete();
