# 每日打卡 · Daily Check-in

专为 iPhone 自用打造的极简每日打卡工具：**PWA 桌面应用 + GitHub 私有仓库云同步 + iOS 快捷指令一键打卡 + Scriptable 原生桌面热力图小组件**。

无需 Mac、无需交苹果开发者年费、永远不会 7 天过期。

- **在线应用地址**：https://meeseeksssss.github.io/daily-checkin/
- **私有数据仓库**：`Meeseeksssss/daily-checkin-data`（仅自己可见，存放习惯配置与每日打卡记录）

---

## 核心功能

- **一键打卡大按钮**：打开即点，带动画与庆祝礼花反馈；支持多习惯切换、自定义 Emoji 与主题色。
- **习惯养成可视化**：当前连续天数（当天未打也不会归零，提示延续）、最长连续天数、本月完成率、最近 16 周热力图。
- **月度日历补卡 & 备注**：点击任意历史日期即可补卡、取消或写一句打卡感想。
- **离线可用 + 自动云同步**：无网时先存本机，恢复网络或切回前台时自动同步；快捷指令打卡后打开 PWA 自动刷新。
- **双仓库隐私架构**：本仓库仅放前端纯静态代码（走免费 GitHub Pages），所有个人打卡记录保存在独立的私有仓库里。

---

## 快速上手（3 分钟完成）

### 第 1 步：把 PWA 装到 iPhone 主屏幕
1. 用 iPhone **Safari** 打开：https://meeseeksssss.github.io/daily-checkin/
2. 点击底部中间的 **分享按钮** → 选择 **「添加到主屏幕」** → 点右上角 **添加**。
3. 桌面就会出现独立的「每日打卡」图标，全屏运行无地址栏。

### 第 2 步：生成一个仅限数据仓库的 GitHub Token
为了让你的 PWA、快捷指令、桌面小组件三端互通数据，需要一个极小权限的 Token：
1. 打开 [GitHub Fine-grained Personal Access Tokens 创建页](https://github.com/settings/personal-access-tokens/new)
2. **Token name**：随便填，比如 `iPhone-Checkin`
3. **Expiration**：建议选 `No expiration`（永不过期）或 `1 year`
4. **Repository access**：选 **`Only select repositories`** → 只勾选 **`daily-checkin-data`**
5. 展开 **Repository permissions** → 找到 **`Contents`** → 改为 **`Read and write`**
6. 滑到底部点 **Generate token**，复制生成的 `github_pat_...` 字符串保存好。
7. 打开 iPhone 桌面的「每日打卡」→ 点右上角 **⚙️ 设置** → 粘贴 Token → 点 **「保存并立即同步」**。

---

### 第 3 步：配置 iPhone「快捷指令」一键打卡（4 步搞定）
配置好后，在 iPhone 桌面或锁屏点一下就能**静默完成打卡**，连应用都不用打开！

1. 打开 iPhone 自带的 **「快捷指令」** App，点右上角 **`+`** 新建，改名为 **`每日打卡`**。
2. 添加第 1 个操作：搜索 **`日期`**（保持默认 `当前日期`）。
3. 添加第 2 个操作：搜索 **`格式化日期`**
   - 点开箭头 → 日期格式选 **`自定`**
   - 格式字符串填入：`yyyy-MM-dd`（注意 `MM` 大写）
4. 添加第 3 个操作：搜索 **`获取 URL 内容`**
   - URL 填入：
     `https://api.github.com/repos/Meeseeksssss/daily-checkin-data/contents/logs/daily/` + 点击键盘上方变量栏插入 **`格式化后的日期`** + `.json`
   - 点开下方展开箭头：
     - **方法**：选 **`PUT`**
     - **标头**（添加 3 项）：
       - `Authorization`：`Bearer 你的Token`（注意 `Bearer` 后面有一个空格）
       - `Accept`：`application/vnd.github+json`
       - `X-GitHub-Api-Version`：`2022-11-28`
     - **请求体**：选 **`JSON`**，添加 2 个「文本」字段：
       - `message`：`checkin`
       - `content`：`e30=`（`{}` 的 Base64 编码）
5. 添加第 4 个操作（结果提示）：搜索 **`如果`**
   - 条件：`URL 的内容` **包含** `"commit"`
   - 在「如果」下方添加 **`显示通知`**，文字写：`✅ 今日打卡成功！`
   - 在「否则」下方再套一个 **`如果`**：`URL 的内容` **包含** `"sha"`
     - 是 → **`显示通知`**：`🎉 今天已经打过卡啦！`
     - 否则 → **`显示通知`**：`⚠️ 打卡失败，请检查网络或 Token`

#### 把快捷指令放到桌面 / 锁屏
- **桌面按钮**：点快捷指令底部「分享」→ **「添加到主屏幕」**；或长按桌面空白处 → `+` → 添加「快捷指令」小组件。
- **每晚定时提醒**：在「快捷指令」底部切到 **「自动化」** → `+` → **「特定时间」**（比如每晚 21:00）→ 添加「显示通知」提醒自己打卡。

---

### 第 4 步（可选）：添加桌面热力图小组件（Scriptable）
如果你想在 iPhone 桌面直接看到**今日是否已打 + 连续天数 + 10 周绿格子热力图**：
1. 在 App Store 免费下载 **Scriptable**。
2. 在 PWA 里点右上角 **⚡ 快捷指令** → 切到 **「Scriptable 桌面组件」** 一键复制代码（或直接复制本仓库 [`scriptable/widget.js`](./scriptable/widget.js)）。
3. 在 Scriptable 新建脚本粘贴代码，保存。
4. 长按 iPhone 桌面 → `+` → 添加 **Scriptable**（小号或中号组件）→ 长按组件点「编辑小组件」→ Script 选刚才建的脚本即可。
