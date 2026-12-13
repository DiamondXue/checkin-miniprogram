const app = getApp();

Page({
  data: {
    activity: null,
    loading: true,
    // 宴会厅布局
    columns: 0,
    tablesPerColumn: 0,
    totalTables: 0,
    seatLayoutText: '',
    // 座位网格：每行 columns 个格子，按行连续编号
    gridRows: [],
    // 本人台号
    myTableNo: null,
    hasTableNo: false,
    // 管理员从活动详情预览时隐藏「我的座位」卡片
    isPreview: false,
  },

  onLoad(options) {
    this.activityId = options.id;
    this.setData({ isPreview: options.preview === '1' });
  },

  onShow() {
    if (this.activityId) this.loadSeatMap();
  },

  async loadSeatMap() {
    const user = app.globalData.currentUser;
    if (!user || !user.staffId) {
      wx.redirectTo({ url: '/pages/login/login' });
      return;
    }
    // 券用户：券作废 / 活动结束时同步失效
    if (!(await app.guardTicketSession())) return;

    try {
      const db = wx.cloud.database();
      const actRes = await db.collection('activities').doc(this.activityId).get();
      const activity = actRes.data;

      if (!activity || !activity.enableSeatMap) {
        this.setData({ loading: false });
        wx.showModal({
          title: '座位表未开放',
          content: '该活动未开启座位表',
          showCancel: false,
          success: () => wx.navigateBack(),
        });
        return;
      }

      const layout = activity.seatLayout || {};
      const columns = parseInt(layout.columns) || 8;
      const tablesPerColumn = parseInt(layout.tablesPerColumn) || 6;
      const totalTables = columns * tablesPerColumn;

      // 本人的台号（云函数读取，安全模式下同样可用；预览模式不查询）
      let myTableNo = null;
      if (!this.data.isPreview) {
        try {
          const pRes = await wx.cloud.callFunction({
            name: 'createActivity',
            data: { action: 'getParticipant', activityId: this.activityId, staffId: user.staffId },
          });
          const record = (pRes.result && pRes.result.record) || null;
          const n = record ? parseInt(record.tableNo) : NaN;
          if (!isNaN(n) && n >= 1 && n <= totalTables) myTableNo = n;
        } catch (e) {
          console.warn('读取台号失败', e);
        }
      }

      // 横向连续编号：第 r 排第 c 列的台号为 r * 列数 + c + 1
      const gridRows = [];
      for (let r = 0; r < tablesPerColumn; r++) {
        const cells = [];
        for (let c = 0; c < columns; c++) {
          const tableNo = r * columns + c + 1;
          cells.push({ tableNo, isMine: tableNo === myTableNo });
        }
        gridRows.push({ key: r, cells });
      }

      wx.setNavigationBarTitle({ title: `${activity.name || '活动'} · 座位表` });

      this.setData({
        activity,
        columns,
        tablesPerColumn,
        totalTables,
        seatLayoutText: `${columns} 列 × 每列 ${tablesPerColumn} 桌 · 共 ${totalTables} 桌`,
        gridRows,
        myTableNo,
        hasTableNo: myTableNo !== null,
        loading: false,
      });
    } catch (err) {
      console.error('加载座位表失败', err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败，请重试', icon: 'none' });
    }
  },

  onShareAppMessage() {
    const { activity } = this.data;
    return {
      title: activity ? `${activity.name} - 座位表` : '座位表',
      path: `/pages/seat-map/seat-map?id=${this.activityId}`,
    };
  },
});
