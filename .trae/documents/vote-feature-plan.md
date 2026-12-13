# 活动投票功能实施计划

## Context

为签到小程序新增"活动投票"功能：创建/编辑活动时通过开关开启并配置投票（题目、选项、单选/多选、多选最多/最少票数）。投票由**管理员手动开始和结束**。用户登录并签到后，在"我的签到"页看到投票按钮，进入投票页提交投票（一人一票，不可修改）。投票结束后用户可查看结果；管理员可在活动详情页实时查看票数并控制开始/结束。

## 数据模型

### activities 集合：新增 `vote` 字段（对象，未开启时不写该字段）
```js
vote: {
  enabled: true,
  title: '今晚吃什么',            // 投票标题
  type: 'single' | 'multi',
  options: [{ key: 'opt_1739...', label: '选项A' }, ...],  // key 创建时生成，与 confirmItems 的 key 生成方式一致
  minChoices: 1,                  // 仅 multi 有效
  maxChoices: 2,                  // 仅 multi 有效
  status: 'pending' | 'open' | 'ended',   // 运行时状态，管理员控制
  startedAt: '',                  // 开始投票时间
  endedAt: '',                    // 结束投票时间
}
```

### 新增 votes 集合（选票，需在云开发控制台手动创建，权限设为「仅创建者可读写」，与 tickets 一致；云函数以管理员身份读写不受权限限制）
```js
{
  activityId,
  voterId,          // staffId 或券号（一人一票的唯一键）
  choices: ['opt_xxx', ...],   // 选中的选项 key 数组
  createdAt: db.serverDate(),
}
```

## 云函数改动：cloudfunctions/createActivity/index.js

沿用现有 `action` 分发模式（该云函数已是参与者操作的统一入口），在文件中新增 3 个 action：

1. **`getVoteData`** — 参数 `{ activityId, voterId(可选) }`
   - 读活动 `vote` 配置；统计 votes 集合（分页拉取，参照 `fetchUniqueParticipants` 的分页写法）按选项计票
   - 返回 `{ success, vote: {title,type,options,minChoices,maxChoices,status}, votedCount, results: [{key,label,count,pct}], myBallot (voterId 传了才查) }`
2. **`submitVote`** — 参数 `{ activityId, voterId, choices }`
   - 服务端校验（不信任前端）：
     - 活动 vote 存在且 `enabled`，`status === 'open'`（未开始/已结束拒绝）
     - 查 participants 确认 voterId 已签到（`checked === true`），落实"签到后才能投票"
     - 查 votes 是否已有该 voterId 的选票，有则拒绝（一人一票不可改）
     - choices 去重且必须是 options 中的 key；single 必须恰好 1 项；multi 须满足 `minChoices <= n <= maxChoices`
   - 写入 votes 集合
3. **`setVoteStatus`** — 参数 `{ activityId, status: 'open' | 'ended' }`
   - 仅允许正向流转 `pending→open`、`open→ended`，同时写 `startedAt/endedAt`（UTC+8，参照 checkin 的时间写法）

## 前端改动

### 1. pages/create-activity/（创建/编辑活动页）
- `data` 新增：`enableVote: false`、`voteTitle: ''`、`voteType: 'single'`、`voteOptions: [{key,label},{key,label}]`（默认 2 个空选项）、`voteMinChoices: 1`、`voteMaxChoices: 1`
- WXML：在「信息安全模式」开关后新增「投票」toggle-row（复用现有 `toggle-row`/`switch` 结构，参照 [create-activity.wxml#L120-L129](file:///Users/xujiafeng/WorkBuddy/Claw/checkin-miniprogram/pages/create-activity/create-activity.wxml#L120-L129)）；开启后显示：
  - 投票标题 input
  - 类型切换（单选/多选，两个 tab 或 radio，参照现有 filter-tab 样式）
  - 选项列表（复用 `confirm-item-row` 的增删行模式，参照 [create-activity.wxml#L132-L158](file:///Users/xujiafeng/WorkBuddy/Claw/checkin-miniprogram/pages/create-activity/create-activity.wxml#L132-L158)），至少 2 项
  - 多选时显示最少/最多票数两个 number input
- `doSave` 校验：开启投票时标题必填、选项 ≥2 且 label 非空、multi 时 `1 <= min <= max <= 选项数`
- `_save`：创建时在 add data 中写入完整 `vote` 对象（status 初始 `'pending'`）；**编辑时保留已存在的 `vote.status/startedAt/endedAt`**，只更新配置字段；`loadActivity` 回填投票字段
- 关闭开关时保存 `vote: { enabled: false, ...其余保留 }`（或 `_.remove`，采用 enabled:false 更简单）

### 2. pages/detail/（管理员活动详情页）
- `loadActivity` 后：若 `activity.vote && activity.vote.enabled`，manage-bar 新增「🗳️ 投票」按钮（参照入场券按钮 [detail.wxml#L97-L99](file:///Users/xujiafeng/WorkBuddy/Claw/checkin-miniprogram/pages/detail/detail.wxml#L97-L99)）
- 新增投票管理面板（参照 staff-panel/ticket-panel 面板结构）：
  - 状态标签：未开始 / 投票中 / 已结束
  - 操作按钮：「开始投票」（pending→open）、「结束投票」（open→ended）→ 调 `setVoteStatus`，成功后刷新
  - 实时结果：调 `getVoteData`（不传 voterId），展示各选项票数 + 进度条 + 已投总人数

### 3. pages/my-checkin/（普通用户签到页）
- 已签到卡片（`myChecked === true`）中、「出示签到码」按钮后新增投票入口（[my-checkin.wxml#L48-L59](file:///Users/xujiafeng/WorkBuddy/Claw/checkin-miniprogram/pages/my-checkin/my-checkin.wxml#L48-L59)）：
  - `activity.vote.enabled` 时显示按钮，`vote.status === 'ended'` 文案为「查看投票结果」，否则「参与投票」
  - navigateTo `/pages/vote/vote?id={{activity._id}}`

### 4. 新增 pages/vote/vote（投票页，注册到 app.json pages 数组）
- `onLoad`：取 `options.id`，未登录跳转登录页（参照 my-checkin 的 `_checkLogin`）
- 加载：`getVoteData`（传 `voterId = currentUser.staffId`）获取配置/我的选票/结果
- 四种状态渲染：
  1. `pending` → 提示"投票尚未开始"
  2. `open` 且未投票 → 投票表单：标题、选项列表（单选 radio 样式 / 多选 checkbox 样式），多选显示"已选 n 项（最少 X，最多 Y）"并实时校验，底部提交按钮 → 调 `submitVote`，成功后 toast 并重新加载
  3. `open` 且已投票 → "已投票"状态，展示自己所选项
  4. `ended` → 结果页：各选项票数 + 百分比条，总投票人数；自己投过的选项高亮
- 样式：沿用项目主题色 #4F46E5、卡片式布局，参照 my-checkin/detail 的 wxss 风格

### 5. app.json
- `pages` 数组新增 `"pages/vote/vote"`

### 6. docs/cloud-database.md
- 追加 votes 集合说明与 activities.vote 字段说明（保持文档与现状一致）

## 需手动操作（部署时）
1. 云开发控制台**新建 votes 集合**，权限设为「仅创建者可读写」
2. 通过微信开发者工具 GUI 重新部署 `createActivity` 云函数（CLI 可能因登录态过期报 41002）

## 验证方式
1. 创建一个开启投票的活动：单选 3 选项 → 保存成功后检查 activities 文档含 vote 字段
2. 编辑该活动：确认投票配置回显、且不重置投票状态
3. 用户端：未签到时 my-checkin 不显示投票按钮；签到后显示，进入投票页
4. 管理员在详情页点「开始投票」→ 用户投票页可提交；提交后不可再次投票（重复提交被服务端拒绝）；多选活动验证 min/max 前后端校验
5. 管理员点「结束投票」→ 用户投票页展示结果（票数/百分比/总人数/自己的选择高亮）；详情页实时结果正确
6. 未签到用户直接进入 vote 页尝试提交 → 服务端拒绝
