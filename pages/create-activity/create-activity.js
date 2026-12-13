const app = getApp();

Page({
  data: {
    isEdit: false,
    activityId: '',
    // 表单字段
    name: '',
    location: '',
    date: '',
    startTime: '09:00',
    endTime: '18:00',
    organizer: '',
    checkinRadius: 500,
    // 位置签到
    enableLocationCheck: false,
    // 扫码确认
    enableScanConfirm: true,
    // 电子签名
    requireSignature: false,
    // 签到时需要玩小游戏（仅对券号用户生效）
    requireGame: true,
    // 座位表：开启后参与者可在签到页查看宴会厅座位并高亮本人台号
    enableSeatMap: false,
    // 宴会厅布局：列数 × 每列桌数（默认 8 列 × 每列 6 桌 = 48 桌）
    seatColumns: 8,
    seatTablesPerColumn: 6,
    // 信息安全模式：名单不显示姓名/部门，工号仅显示后6位
    secureMode: false,
    // 意向收集
    enableVote: false,
    voteTitle: '',
    voteType: 'single',            // 'single' | 'multi'
    voteOptions: [
      { key: 'opt_1', label: '' },
      { key: 'opt_2', label: '' },
    ],
    voteMinChoices: 1,
    voteMaxChoices: 1,
    confirmItems: [
      { key: 'tea', label: '下午茶点', total: 50 },
      { key: 'gift', label: '活动礼品', total: 30 },
    ],
    // 位置
    latitude: null,
    longitude: null,
    locationAddress: '',
    // 参与者
    participantInput: '',
    // 加载
    saving: false,
    loading: true,
  },

  onLoad(options) {
    if (options.id) {
      // 编辑模式
      this.setData({ isEdit: true, activityId: options.id });
      this.loadActivity(options.id);
    } else if (options.copyFrom) {
      // 复制模式：预填源活动配置，但作为新建活动保存
      this.loadActivity(options.copyFrom, true);
    } else {
      this.setData({ loading: false });
      // 默认主办方为当前用户名
      const user = app.globalData.currentUser;
      if (user) {
        this.setData({ organizer: user.name || user.dept || '' });
      }
    }
  },

  async loadActivity(id, isCopy = false) {
    try {
      const db = wx.cloud.database();
      const res = await db.collection('activities').doc(id).get();
      const act = res.data;
      // 保留源活动的收集运行状态（复制模式除外，副本作为新活动重新开始收集）
      this._origVote = isCopy ? null : (act.vote || null);
      this.setData({
        name: isCopy ? `${act.name || ''}（副本）` : (act.name || ''),
        location: act.location || '',
        date: act.date || '',
        startTime: act.startTime || '09:00',
        endTime: act.endTime || '18:00',
        organizer: act.organizer || '',
        checkinRadius: act.checkinRadius || 500,
        enableLocationCheck: !!act.latitude,
        latitude: act.latitude || null,
        longitude: act.longitude || null,
        locationAddress: act.latitude ? '已设置' : '',
        participantInput: (act.participantStaffIds || []).join(', '),
        enableScanConfirm: act.enableScanConfirm !== false,
        requireSignature: !!act.requireSignature,
        requireGame: act.requireGame !== false,
        enableSeatMap: !!act.enableSeatMap,
        seatColumns: (act.seatLayout && act.seatLayout.columns) || 8,
        seatTablesPerColumn: (act.seatLayout && act.seatLayout.tablesPerColumn) || 6,
        secureMode: !!act.secureMode,
        enableVote: !!(act.vote && act.vote.enabled),
        voteTitle: (act.vote && act.vote.title) || '',
        voteType: (act.vote && act.vote.type) || 'single',
        voteOptions: (act.vote && act.vote.options && act.vote.options.length > 0)
          ? act.vote.options.map(o => ({ key: o.key, label: o.label }))
          : [{ key: 'opt_1', label: '' }, { key: 'opt_2', label: '' }],
        voteMinChoices: (act.vote && act.vote.minChoices) || 1,
        voteMaxChoices: (act.vote && act.vote.maxChoices) || 1,
        confirmItems: (act.confirmItems && act.confirmItems.length > 0)
          ? act.confirmItems.map(item => ({ ...item, total: item.total }))  // 兼容旧数据
          : [{ key: 'tea', label: '下午茶点', total: 50 }, { key: 'gift', label: '活动礼品', total: 30 }],
        loading: false,
      });
      wx.setNavigationBarTitle({ title: isCopy ? '复制活动' : '编辑活动' });
    } catch (err) {
      console.error('加载活动失败', err);
      this.setData({ loading: false });
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  onInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [field]: e.detail.value });
  },

  onDateChange(e) {
    this.setData({ date: e.detail.value });
  },

  onStartTimeChange(e) {
    this.setData({ startTime: e.detail.value });
  },

  onEndTimeChange(e) {
    this.setData({ endTime: e.detail.value });
  },

  onRadiusInput(e) {
    this.setData({ checkinRadius: parseInt(e.detail.value) || 0 });
  },

  // 选择位置
  chooseLocation() {
    wx.chooseLocation({
      success: (res) => {
        this.setData({
          latitude: res.latitude,
          longitude: res.longitude,
          location: res.name || res.address || '',
          locationAddress: res.address || res.name || '',
        });
      },
      fail: (err) => {
        if (err.errMsg.indexOf('auth deny') !== -1 || err.errMsg.indexOf('authorize') !== -1) {
          wx.showModal({
            title: '位置权限',
            content: '需要授权位置信息才能选择地点，请在设置中开启',
            confirmText: '去设置',
            success: (modalRes) => {
              if (modalRes.confirm) {
                wx.openSetting();
              }
            }
          });
        }
      }
    });
  },

  // 清除位置
  clearLocation() {
    this.setData({ latitude: null, longitude: null, locationAddress: '' });
  },

  // === 扫码确认 ===

  // 切换扫码确认开关
  onScanConfirmToggle() {
    this.setData({ enableScanConfirm: !this.data.enableScanConfirm });
  },

  // 切换电子签名开关
  onSignatureToggle() {
    this.setData({ requireSignature: !this.data.requireSignature });
  },

  // 切换签到时小游戏开关
  onGameToggle() {
    this.setData({ requireGame: !this.data.requireGame });
  },

  // 切换座位表开关
  onSeatMapToggle() {
    this.setData({ enableSeatMap: !this.data.enableSeatMap });
  },

  onSeatColumnsInput(e) {
    const val = parseInt(e.detail.value);
    this.setData({ seatColumns: isNaN(val) ? 0 : val });
  },

  onSeatTablesPerColumnInput(e) {
    const val = parseInt(e.detail.value);
    this.setData({ seatTablesPerColumn: isNaN(val) ? 0 : val });
  },

  // 切换信息安全模式开关
  onSecureModeToggle() {
    this.setData({ secureMode: !this.data.secureMode });
  },

  // === 意向收集 ===

  // 切换收集开关
  onVoteToggle() {
    this.setData({ enableVote: !this.data.enableVote });
  },

  // 切换选择方式（单选/多选）
  onVoteTypeChange(e) {
    this.setData({ voteType: e.currentTarget.dataset.type });
  },

  // 修改选项文本
  onVoteOptionInput(e) {
    const index = parseInt(e.currentTarget.dataset.index);
    const key = `voteOptions[${index}].label`;
    this.setData({ [key]: e.detail.value });
  },

  // 添加选项
  addVoteOption() {
    const options = this.data.voteOptions;
    const key = 'opt_' + Date.now();
    this.setData({
      voteOptions: [...options, { key, label: '' }],
    });
  },

  // 删除选项
  removeVoteOption(e) {
    const index = parseInt(e.currentTarget.dataset.index);
    const options = this.data.voteOptions;
    if (options.length <= 2) {
      wx.showToast({ title: '至少保留2个选项', icon: 'none' });
      return;
    }
    this.setData({ voteOptions: options.filter((_, i) => i !== index) });
  },

  onVoteMinInput(e) {
    const val = parseInt(e.detail.value);
    this.setData({ voteMinChoices: isNaN(val) ? 0 : val });
  },

  onVoteMaxInput(e) {
    const val = parseInt(e.detail.value);
    this.setData({ voteMaxChoices: isNaN(val) ? 0 : val });
  },

  // 切换位置签到开关
  onLocationCheckToggle() {
    const enable = !this.data.enableLocationCheck;
    const update = { enableLocationCheck: enable };
    if (!enable) {
      update.latitude = null;
      update.longitude = null;
      update.locationAddress = '';
    }
    this.setData(update);
  },

  // 修改确认项目标签
  onConfirmLabelInput(e) {
    const index = parseInt(e.currentTarget.dataset.index);
    const key = `confirmItems[${index}].label`;
    this.setData({ [key]: e.detail.value });
  },

  onConfirmTotalInput(e) {
    const index = parseInt(e.currentTarget.dataset.index);
    const val = parseInt(e.detail.value);
    const key = `confirmItems[${index}].total`;
    this.setData({ [key]: isNaN(val) ? 0 : val });
  },

  // 添加确认项目
  addConfirmItem() {
    const items = this.data.confirmItems;
    const key = 'item_' + Date.now();
    this.setData({
      confirmItems: [...items, { key, label: '', total: 0 }],
    });
  },

  // 删除确认项目
  removeConfirmItem(e) {
    const index = parseInt(e.currentTarget.dataset.index);
    const items = this.data.confirmItems.filter((_, i) => i !== index);
    this.setData({ confirmItems: items });
  },

  async doSave() {
    const { name, location, date, startTime, endTime, organizer, checkinRadius, saving, isEdit } = this.data;

    if (saving) return;

    // 表单验证
    if (!name.trim()) {
      wx.showToast({ title: '请输入活动名称', icon: 'none' });
      return;
    }
    if (!location.trim()) {
      wx.showToast({ title: '请输入活动地点', icon: 'none' });
      return;
    }
    if (this.data.enableLocationCheck && !this.data.latitude) {
      wx.showToast({ title: '请选择签到地点', icon: 'none' });
      return;
    }
    if (!date) {
      wx.showToast({ title: '请选择活动日期', icon: 'none' });
      return;
    }
    if (!startTime || !endTime) {
      wx.showToast({ title: '请设置时间', icon: 'none' });
      return;
    }
    if (!organizer.trim()) {
      wx.showToast({ title: '请输入主办方', icon: 'none' });
      return;
    }

    // 意向收集校验
    if (this.data.enableVote) {
      if (!this.data.voteTitle.trim()) {
        wx.showToast({ title: '请输入收集主题', icon: 'none' });
        return;
      }
      const validOptions = this.data.voteOptions.filter(o => o.label.trim());
      if (validOptions.length < 2) {
        wx.showToast({ title: '请至少填写2个选项', icon: 'none' });
        return;
      }
      if (this.data.voteType === 'multi') {
        const min = this.data.voteMinChoices;
        const max = this.data.voteMaxChoices;
        if (!(min >= 1)) {
          wx.showToast({ title: '最少选择数需≥1', icon: 'none' });
          return;
        }
        if (!(max >= min && max <= validOptions.length)) {
          wx.showToast({ title: '最多选择数需在最少选择数与选项数之间', icon: 'none' });
          return;
        }
      }
    }

    // 座位表布局校验
    if (this.data.enableSeatMap) {
      const columns = parseInt(this.data.seatColumns);
      const tablesPerColumn = parseInt(this.data.seatTablesPerColumn);
      if (!(columns >= 1 && columns <= 30)) {
        wx.showToast({ title: '列数需在 1~30 之间', icon: 'none' });
        return;
      }
      if (!(tablesPerColumn >= 1 && tablesPerColumn <= 30)) {
        wx.showToast({ title: '每列桌数需在 1~30 之间', icon: 'none' });
        return;
      }
    }

    // 解析参与者工号
    const participantInput = this.data.participantInput.trim();
    const participantStaffIds = participantInput
      ? participantInput.split(/[,，\s\n]+/).map(s => s.trim()).filter(s => s.length > 0)
      : [];

    if (participantStaffIds.length === 0) {
      wx.showModal({
        title: '无参与者',
        content: '未添加任何参与者工号，确认创建？',
        success: (res) => { if (res.confirm) this._save(participantStaffIds); }
      });
      return;
    }

    this._save(participantStaffIds);
  },

  async _save(participantStaffIds) {
    this.setData({ saving: true });

    const user = app.globalData.currentUser;
    const db = wx.cloud.database();
    const { isEdit, activityId, name, location, date, startTime, endTime, organizer, checkinRadius, enableLocationCheck, enableScanConfirm, requireSignature, requireGame, secureMode, confirmItems } = this.data;
    // 关闭位置签到时不保存经纬度
    const latitude = enableLocationCheck ? this.data.latitude : null;
    const longitude = enableLocationCheck ? this.data.longitude : null;

    // 座位表布局（关闭座位表时保留配置，避免误关丢失）
    const seatLayout = {
      columns: parseInt(this.data.seatColumns) || 8,
      tablesPerColumn: parseInt(this.data.seatTablesPerColumn) || 6,
    };

    // 过滤掉空标签的确认项目，并计算余量初始值
    const validConfirmItems = (confirmItems || []).filter(item => item.label.trim());
    const remainingCounts = {};
    validConfirmItems.forEach(item => {
      if (item.total !== undefined && item.total !== null && item.total > 0) {
        remainingCounts[item.key] = item.total;
      }
    });

    // 构建收集配置（关闭时保留配置仅置 enabled=false，避免误关丢失配置）
    const validVoteOptions = (this.data.voteOptions || [])
      .filter(o => o.label.trim())
      .map(o => ({ key: o.key, label: o.label.trim() }));
    const voteData = {
      enabled: !!this.data.enableVote,
      title: this.data.voteTitle.trim(),
      type: this.data.voteType,
      options: validVoteOptions,
      minChoices: this.data.voteType === 'multi' ? (parseInt(this.data.voteMinChoices) || 1) : 1,
      maxChoices: this.data.voteType === 'multi' ? (parseInt(this.data.voteMaxChoices) || 1) : 1,
      status: (this._origVote && this._origVote.status) || 'pending',
      startedAt: (this._origVote && this._origVote.startedAt) || '',
      endedAt: (this._origVote && this._origVote.endedAt) || '',
    };

    try {
      if (isEdit) {
        // 编辑模式：更新活动
        const updateData = {
          name: name.trim(),
          location: location.trim(),
          date,
          startTime,
          endTime,
          organizer: organizer.trim(),
          checkinRadius: parseInt(checkinRadius) || 0,
          latitude: latitude || null,
          longitude: longitude || null,
          participantStaffIds: participantStaffIds,
          enableScanConfirm: !!enableScanConfirm,
          requireSignature: !!requireSignature,
          requireGame: !!requireGame,
          enableSeatMap: !!this.data.enableSeatMap,
          seatLayout,
          secureMode: !!secureMode,
          confirmItems: validConfirmItems,
          remainingCounts,
          vote: voteData,
        };
        await db.collection('activities').doc(activityId).update({ data: updateData });

        // 同步创建/更新参与者（addParticipants 会自动去重）
        if (participantStaffIds.length > 0) {
          const BATCH = 20;
          const total = participantStaffIds.length;
          for (let i = 0; i < total; i += BATCH) {
            const batch = participantStaffIds.slice(i, i + BATCH);
            wx.showLoading({ title: `同步中 ${Math.min(i + BATCH, total)}/${total}…`, mask: true });
            await wx.cloud.callFunction({
              name: 'createActivity',
              data: { action: 'addParticipants', activityId, staffIds: batch },
            });
          }
          wx.hideLoading();
        }

        wx.showToast({ title: '保存成功', icon: 'success' });
        setTimeout(() => wx.navigateBack(), 800);
      } else {
        // 创建模式
        const res = await db.collection('activities').add({
          data: {
            name: name.trim(),
            location: location.trim(),
            date,
            startTime,
            endTime,
            organizer: organizer.trim(),
            checkinRadius: parseInt(checkinRadius) || 0,
            latitude: latitude || null,
            longitude: longitude || null,
            creatorStaffId: user.staffId,
            creatorName: user.name || user.staffId,
            participantStaffIds: participantStaffIds,
            enableScanConfirm: !!enableScanConfirm,
            requireSignature: !!requireSignature,
            requireGame: !!requireGame,
            enableSeatMap: !!this.data.enableSeatMap,
            seatLayout,
            secureMode: !!secureMode,
            confirmItems: validConfirmItems,
            remainingCounts,
            vote: voteData,
            createdAt: db.serverDate(),
          },
        });

        // 创建参与者：分批调用云函数，每批50人，避免3秒超时
        const actId = res._id;

        if (participantStaffIds.length > 0) {
          const BATCH = 20;
          const total = participantStaffIds.length;
          let added = 0;

          for (let i = 0; i < total; i += BATCH) {
            const batch = participantStaffIds.slice(i, i + BATCH);
            wx.showLoading({ title: `导入中 ${Math.min(i + BATCH, total)}/${total}…`, mask: true });
            await wx.cloud.callFunction({
              name: 'createActivity',
              data: {
                action: 'createParticipants',
                activityId: actId,
                staffIds: batch,
              },
            });
            added += batch.length;
          }
          wx.hideLoading();
        }

        wx.showToast({ title: '创建成功', icon: 'success' });
        setTimeout(() => wx.navigateBack(), 800);
      }
    } catch (err) {
      console.error('保存失败', err);
      this.setData({ saving: false });
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  },

  // 删除活动（编辑模式）
  doDelete() {
    wx.showModal({
      title: '删除活动',
      content: '确认删除此活动？此操作不可恢复。',
      confirmColor: '#EF4444',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          const { activityId } = this.data;

          // 先通过云函数删除参与者子集合
          await wx.cloud.callFunction({
            name: 'createActivity',
            data: { action: 'deleteParticipants', activityId },
          });

          // 再删除主文档
          const db = wx.cloud.database();
          await db.collection('activities').doc(activityId).remove();

          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 800);
        } catch (err) {
          console.error('删除失败', err);
          wx.showToast({ title: '删除失败', icon: 'none' });
        }
      }
    });
  },
});
