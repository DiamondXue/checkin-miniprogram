// 云函数：auth
// 用途：登录链路的服务端校验，作为用户身份与角色的唯一可信来源
// action：
//   loginByStaff  { staffId }  工号登录，校验 users 集合
//   verifySession { staffId }  冷启动恢复登录态，校验工号 / 入场券是否仍然有效
// 返回：{ success, user } 或 { success: false, code, error }
// 失败码：INVALID_TICKET 券不存在 / TICKET_REVOKED 券已作废 /
//        ACTIVITY_ENDED 活动已结束(含显式停用) / ACTIVITY_NOT_FOUND 活动不存在 /
//        NOT_FOUND 工号未注册 / INVALID_FORMAT 格式错误 / SERVER_ERROR 服务异常
// user 仅包含白名单字段：staffId / name / dept / roles / isTicket / activityId

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const STAFF_RE = /^\d{8}$/;
const TICKET_RE = /^[A-Z]\d{7}$/;
const CST_OFFSET_MIN = 8 * 60;

// 活动是否已结束：与小程序端 index/my-checkin 的 _getActivityStatus 规则保持一致
// 活动日期早于今天，或当天当前时间晚于 endTime，均视为已结束
function isActivityEnded(activity) {
  if (!activity || !activity.date) return false;

  const now = new Date(Date.now() + CST_OFFSET_MIN * 60000);
  const todayStr = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  const currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();

  const actDate = String(activity.date).replace(/-/g, '');
  if (actDate < todayStr) return true;
  if (actDate > todayStr) return false;

  const [endH, endM] = String(activity.endTime || '23:59').split(':').map(Number);
  const endMinutes = (isNaN(endH) ? 23 : endH) * 60 + (isNaN(endM) ? 59 : endM);
  return currentMinutes > endMinutes;
}

// 兼容历史数据：roles 数组 / 单值 role 字段
function normalizeRoles(doc) {
  const list = Array.isArray(doc.roles) ? doc.roles : (doc.role ? [doc.role] : ['user']);
  const roles = [];
  list.forEach((r) => {
    if (r && roles.indexOf(r) === -1) roles.push(r);
  });
  return roles;
}

// 按工号查询用户
// 历史数据可能存在同一 staffId 的重复记录：姓名/部门取 _id === staffId 的那条，
// roles 合并去重，避免重复记录导致管理员角色丢失
async function findStaff(staffId) {
  const { data } = await db.collection('users').where({ staffId }).limit(20).get();
  if (!data || data.length === 0) return null;

  const primary = data.find((u) => u._id === staffId) || data[0];
  const roles = [];
  data.forEach((u) => {
    normalizeRoles(u).forEach((r) => {
      if (roles.indexOf(r) === -1) roles.push(r);
    });
  });

  return {
    staffId,
    name: primary.name || '',
    dept: primary.dept || '',
    roles: roles.length ? roles : ['user'],
    isTicket: false,
    activityId: '',
  };
}

// 校验入场券：未作废、活动未结束且仍然存在
// 返回 { user } 或 { error: { code, message } }，便于客户端区分具体失效原因
async function findTicket(ticketNo) {
  const { data } = await db.collection('tickets').where({ ticketNo }).limit(1).get();
  const ticket = data && data[0];
  if (!ticket) {
    return { error: { code: 'INVALID_TICKET', message: '入场券无效，请核对后重试' } };
  }
  if (!ticket.activityId) {
    return { error: { code: 'INVALID_TICKET', message: '入场券未绑定活动' } };
  }

  let activity = null;
  try {
    const actRes = await db.collection('activities').doc(ticket.activityId).get();
    activity = actRes.data;
  } catch (e) {
    return { error: { code: 'ACTIVITY_NOT_FOUND', message: '绑定的活动不存在或已删除' } };
  }
  if (!activity) {
    return { error: { code: 'ACTIVITY_NOT_FOUND', message: '绑定的活动不存在或已删除' } };
  }

  // 活动级失效优先：显式停用或时间已过，统一提示"活动已结束"
  // 这样批量停用后的券不会退化成单张券的"已作废"提示
  if (activity.ticketsRevoked) {
    return { error: { code: 'ACTIVITY_ENDED', message: '活动已结束，入场券已失效' } };
  }
  if (isActivityEnded(activity)) {
    return { error: { code: 'ACTIVITY_ENDED', message: '活动已结束，入场券已失效' } };
  }
  // 单张券被单独作废
  if (ticket.revoked) {
    return { error: { code: 'TICKET_REVOKED', message: '该入场券已作废' } };
  }

  return {
    user: {
      staffId: ticketNo,
      name: ticketNo,
      dept: '',
      roles: ['ticket'],
      isTicket: true,
      activityId: ticket.activityId,
    },
  };
}

async function resolveUser(staffId) {
  // 入场券与工号格式天然不冲突，身份类型由服务端按格式判定，不信任客户端传值
  if (TICKET_RE.test(staffId)) return findTicket(staffId);
  if (STAFF_RE.test(staffId)) {
    const user = await findStaff(staffId);
    if (!user) {
      return { error: { code: 'NOT_FOUND', message: '工号未注册，请联系活动负责人添加' } };
    }
    return { user };
  }
  return null;
}

exports.main = async (event = {}) => {
  const action = event.action;
  const staffId = String(event.staffId || '').trim().toUpperCase();

  if (action !== 'loginByStaff' && action !== 'verifySession') {
    return { success: false, code: 'UNKNOWN_ACTION', error: '未知操作' };
  }

  try {
    // 工号登录接受 8 位工号；同时兼容券号格式，便于统一返回券失效的具体原因
    if (action === 'loginByStaff' && !STAFF_RE.test(staffId) && !TICKET_RE.test(staffId)) {
      return { success: false, code: 'INVALID_FORMAT', error: '工号必须是 8 位数字' };
    }

    const resolved = await resolveUser(staffId);

    if (!resolved) {
      return { success: false, code: 'INVALID_FORMAT', error: '工号必须是 8 位数字' };
    }
    if (resolved.error) {
      return { success: false, code: resolved.error.code, error: resolved.error.message };
    }

    return { success: true, user: resolved.user };
  } catch (err) {
    console.error('auth 失败', action, staffId, err);
    return { success: false, code: 'SERVER_ERROR', error: '服务异常，请稍后重试' };
  }
};
