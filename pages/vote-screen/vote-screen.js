// 意向收集大屏页（备用投屏方案：手机投屏 / PC 版微信放大窗口）
// 数据来源：云函数 createActivity 的 getVoteData（只读取聚合统计，不含个人信息）
const POLL_MS = 3000;

const STATUS_TEXT = { pending: '准备中', open: '收集中', ended: '已结束' };

Page({
  data: {
    loading: true,
    error: '',
    vote: null,
    statusText: '连接中',
    metaText: '',
    hintText: '正在加载…',
    votedCount: 0,
    updatedAt: '',
    results: [],
  },

  onLoad(options) {
    this.activityId = options.id || '';
    this.prevCounts = {};
    if (!this.activityId) {
      this.setData({ loading: false, error: '缺少活动参数' });
      return;
    }
    wx.setKeepScreenOn({ keepScreenOn: true });
    this.load();
  },

  onShow() {
    if (this.activityId && !this._polling) this.startPolling();
    wx.setKeepScreenOn({ keepScreenOn: true });
  },

  onHide() {
    this.stopPolling();
  },

  onUnload() {
    this.stopPolling();
    wx.setKeepScreenOn({ keepScreenOn: false });
  },

  startPolling() {
    this._polling = true;
    this.stopTimer();
    this._timer = setInterval(() => this.load(), POLL_MS);
  },

  stopPolling() {
    this._polling = false;
    this.stopTimer();
  },

  stopTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  clearRevealTimers() {
    (this._revealTimers || []).forEach(t => clearTimeout(t));
    this._revealTimers = [];
  },

  async load() {
    if (this._loading) return;
    this._loading = true;
    try {
      const res = await wx.cloud.callFunction({
        name: 'createActivity',
        data: { action: 'getVoteData', activityId: this.activityId },
      });
      const r = res.result || {};
      if (!r.success) throw new Error(r.error || '加载失败');
      this.applyData(r);
    } catch (err) {
      console.error('大屏数据加载失败', err);
      if (!this.data.vote) {
        this.setData({ loading: false, error: '加载失败，请检查网络后重试' });
      } else {
        this.setData({ updatedAt: '连接中断，重试中…' });
      }
    }
    this._loading = false;
  },

  applyData(r) {
    const vote = r.vote || {};
    const prevStatus = (this.data.vote && this.data.vote.status) || '';
    const prevCounts = this.prevCounts || {};
    const isEnded = vote.status === 'ended';

    // 已结束：按票数从高到低揭晓；收集中：保持选项原始顺序，避免排序抖动
    const list = (r.results || []).slice();
    if (isEnded) list.sort((a, b) => b.count - a.count);

    let max = 0;
    let leaderKey = '';
    list.forEach(item => {
      if (item.count > max) {
        max = item.count;
        leaderKey = item.key;
      }
    });
    if (!max) max = 1;

    const rows = list.map((item, idx) => {
      const delta = prevCounts[item.key] !== undefined ? item.count - prevCounts[item.key] : 0;
      return {
        key: item.key,
        label: item.label,
        count: item.count,
        pct: item.pct,
        rank: isEnded ? idx + 1 : '',
        leader: !isEnded && item.key === leaderKey && item.count > 0,
        winner: isEnded && idx === 0 && item.count > 0,
        delta: delta > 0 ? `+${delta}` : '',
        w: item.count > 0 ? Math.max(4, Math.round(item.count / max * 100)) : 0,
        visible: true,
      };
    });

    const meta = [];
    if (r.activityName) meta.push(r.activityName);
    meta.push(vote.type === 'multi' ? `多选（限选 ${vote.minChoices}~${vote.maxChoices} 项）` : '单选');

    this.setData({
      loading: false,
      error: '',
      vote,
      statusText: STATUS_TEXT[vote.status] || '连接中',
      metaText: meta.join(' · '),
      votedCount: r.votedCount || 0,
      updatedAt: `更新于 ${this.nowText()}`,
    });

    const justEnded = isEnded && prevStatus !== 'ended';
    if (justEnded) {
      // 揭晓：先归零隐藏，再逐条点亮
      this.clearRevealTimers();
      this.setData({ results: rows.map(row => ({ ...row, visible: false, w: 0 })) });
      this._revealTimers = [];
      rows.forEach((row, idx) => {
        const timer = setTimeout(() => {
          this.setData({
            [`results[${idx}].visible`]: true,
            [`results[${idx}].w`]: row.w,
          });
        }, 200 + idx * 260);
        this._revealTimers.push(timer);
      });
    } else {
      this.clearRevealTimers();
      this.setData({ results: rows });
    }

    this.setData({
      hintText: isEnded
        ? '收集已结束 · 以上为最终票数'
        : (r.votedCount ? '每 3 秒自动刷新' : '等待第一份意向提交…'),
    });

    this.prevCounts = {};
    list.forEach(item => { this.prevCounts[item.key] = item.count; });
  },

  nowText() {
    const d = new Date();
    const p = n => (n < 10 ? `0${n}` : `${n}`);
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  },

  onRetry() {
    this.setData({ loading: true, error: '' });
    this.load();
    if (this.activityId && !this._polling) this.startPolling();
  },
});
