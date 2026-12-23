#!/usr/bin/env node
/**
 * 网易云音乐每日签到（仅用于个人账号日常签到）
 * 用法：node netease-signin.js
 * Cookie 存放在同目录的 netease-cookie.txt 中
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const DIR = __dirname;
const COOKIE_FILE = path.join(DIR, 'netease-cookie.txt');
const LOG_FILE = path.join(DIR, 'netease-signin.log');
const STATE_FILE = path.join(DIR, 'netease-signin-state.json');
const SIGNIN_MODULE_ID = '1207signin-1207signin';

const BASE_URL = 'https://music.163.com';
const EAPI_URL = 'https://interface.music.163.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// 桌面端「黑胶乐签」走 EAPI，而不是 WEAPI；用 WEAPI 调用会返回 code=200/data=true 但不写入乐签记录。
const EAPI_UA = 'NeteaseMusic/9.2.85.250418145357(9002085);Dalvik/2.1.0 (Linux; U; Android 9; SM-S9180 Build/PQ3B.190801.10101846)';
const EAPI_KEY = 'e82ckenh8dichen8';

const aesKey = '0CoJUm6Qyw8W8jud';
const iv = '0102030405060708';
const pubKey = '010001';
const modulus = '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7';

const SESSION_LINES = [];

function log(line) {
  const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
  const text = `[${stamp}] ${line}`;
  console.log(text);
  SESSION_LINES.push(text);
  try {
    fs.appendFileSync(LOG_FILE, text + '\n', 'utf8');
  } catch (e) {
    // 日志写入失败不影响签到
  }
}

// Server酱（ServerChan）推送：SendKey 只从环境变量读取，绝不写入代码或日志。
// 未配置 SendKey、或使用 --raw/--raw-eapi 调试模式时跳过；推送失败不影响签到结果。
async function pushNotify(title, summary) {
  const sendkey = (process.env.SERVERCHAN_SENDKEY || '').trim();
  if (!sendkey) return;
  if (process.argv.includes('--raw') || process.argv.includes('--raw-eapi')) return;
  const parts = [];
  if (summary) parts.push(summary);
  if (SESSION_LINES.length) {
    parts.push('运行日志：', '```', ...SESSION_LINES.slice(-40), '```');
  }
  const desp = parts.join('\n\n').slice(0, 8000);
  try {
    const resp = await fetch(`https://sctapi.ftqq.com/${encodeURIComponent(sendkey)}.send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ title: String(title).slice(0, 32), desp }).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const json = await resp.json().catch(() => ({}));
    if (json.code === 0) {
      log('Server酱推送成功。');
    } else {
      log(`Server酱推送失败：code=${json.code} ${json.message || ''}`);
    }
  } catch (e) {
    log(`Server酱推送异常：${e.message}`);
  }
}

function readCookie() {
  let cookie = (process.env.NETEASE_COOKIE || '').trim();
  if (!cookie) {
    if (!fs.existsSync(COOKIE_FILE)) {
      throw new Error(`找不到 Cookie：请设置环境变量 NETEASE_COOKIE，或创建 ${COOKIE_FILE}`);
    }
    cookie = fs.readFileSync(COOKIE_FILE, 'utf8').trim();
  }
  // 允许把整段 curl 命令或带 "Cookie:" 前缀的文本粘进来
  cookie = cookie.replace(/^Cookie:\s*/i, '');
  if (cookie.toLowerCase().includes('粘贴') || cookie.includes('MUSIC_U=') === false) {
    throw new Error('Cookie 尚未填写：请打开 netease-cookie.txt，把浏览器复制的完整 Cookie 粘贴进去（必须包含 MUSIC_U 和 __csrf）。');
  }
  if (cookie.includes('__csrf=') === false) {
    throw new Error('Cookie 缺少 __csrf 字段，请从浏览器 Network 里复制完整 Cookie。');
  }
  return cookie;
}

function md5(text) {
  return crypto.createHash('md5').update(text, 'utf8').digest('hex');
}

function cookiesFromHeaders(headers) {
  const jar = new Map();
  let raw = [];
  if (typeof headers.getSetCookie === 'function') {
    raw = headers.getSetCookie();
  } else {
    const single = headers.get('set-cookie');
    raw = single ? [single] : [];
  }
  for (const item of raw) {
    const pair = item.split(';')[0].trim();
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return jar;
}

function cookieString(jar) {
  return [...jar].map(([key, value]) => `${key}=${value}`).join('; ');
}

async function loginByPhone() {
  const phone = (process.env.NETEASE_PHONE || '').trim();
  const password = (process.env.NETEASE_PASSWORD || '').trim();
  if (!phone || !password) return null;

  const jar = new Map();
  const init = await fetch(`${BASE_URL}/`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(20000),
  });
  cookiesFromHeaders(init.headers).forEach((value, key) => jar.set(key, value));

  const csrf = jar.get('__csrf') || '';
  const params = {
    phone,
    countrycode: '86',
    password: md5(password),
    rememberLogin: 'true',
    csrf_token: csrf,
  };
  const resp = await fetch(`${BASE_URL}/weapi/login/cellphone`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': UA,
      'Referer': 'https://music.163.com/',
      'Origin': 'https://music.163.com',
      'Cookie': `${cookieString(jar)}; os=pc; Appver=8.7.01`,
    },
    body: weapi(params),
    signal: AbortSignal.timeout(20000),
  });
  cookiesFromHeaders(resp.headers).forEach((value, key) => jar.set(key, value));
  const json = await resp.json().catch(() => ({}));

  if (json.code !== 200 || !jar.has('MUSIC_U')) {
    const msg = json.msg || json.message || '无提示';
    const extra = /验证码|captcha/i.test(msg) || json.captchaId ? '（触发验证码，自动登录暂不支持）' : '';
    const error = new Error(`手机号登录失败：code=${json.code} msg=${msg}${extra}`);
    // 密码错误、触发验证码、8810 机房风控这类确定性失败不重试，避免无意义请求
    if (/密码错误|验证码|captcha|账号不存在|502|8810|网络环境存在安全风险/.test(msg) || json.captchaId || json.code === 502 || json.code === 8810) {
      error.noRetry = true;
    }
    throw error;
  }
  log(`手机号登录成功：${json.profile?.nickname || phone}`);
  const result = { cookie: cookieString(jar), csrfToken: jar.get('__csrf') || csrf };
  // 账号登录成功即自动写回 NETEASE_COOKIE secret，实现 Cookie 自愈续期
  if (result.cookie.includes('MUSIC_U=') && result.cookie.includes('__csrf=')) {
    await updateCookieSecret(result.cookie);
  } else {
    log('登录结果缺少 MUSIC_U 或 __csrf，跳过写回 Cookie secret');
  }
  return result;
}

// 用 GH_PAT + tweetnacl (libsodium sealed box) 把新 Cookie 加密写回仓库 secret
async function updateCookieSecret(cookie) {
  const pat = (process.env.GH_PAT || '').trim();
  if (!pat) {
    log('未配置 GH_PAT，跳过写回 NETEASE_COOKIE secret');
    return false;
  }
  try {
    // libsodium-wrappers 的 crypto_box_seal 与 GitHub Secrets 官方加密规范完全一致
    const sodium = require('libsodium-wrappers');
    await sodium.ready;
    const repo = process.env.GITHUB_REPOSITORY || 'qqhsx/netease-signin';
    const base = `https://api.github.com/repos/${repo}/actions/secrets`;
    const headers = {
      Authorization: `Bearer ${pat}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'netease-signin',
    };
    const pkResp = await fetch(`${base}/public-key`, { headers, signal: AbortSignal.timeout(15000) });
    if (!pkResp.ok) throw new Error(`获取公钥失败 HTTP ${pkResp.status}`);
    const pkInfo = await pkResp.json();
    const sealed = sodium.crypto_box_seal(Buffer.from(cookie, 'utf8'), Buffer.from(pkInfo.key, 'base64'));
    const putResp = await fetch(`${base}/NETEASE_COOKIE`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        encrypted_value: Buffer.from(sealed).toString('base64'),
        key_id: pkInfo.key_id,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!putResp.ok) {
      const errText = await putResp.text().catch(() => '');
      throw new Error(`写回 secret 失败 HTTP ${putResp.status} ${errText.slice(0, 120)}`);
    }
    log('已自动写回 NETEASE_COOKIE secret（账号登录自动续期成功）');
    return true;
  } catch (e) {
    log(`写回 NETEASE_COOKIE secret 失败：${e.message}`);
    return false;
  }
}

function cookieValue(cookie, name) {
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? match[1] : '';
}

function aesEncrypt(text, key) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64');
}

function modPow(base, exponent, modulus) {
  let result = 1n;
  base %= modulus;
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % modulus;
    exponent >>= 1n;
    base = (base * base) % modulus;
  }
  return result;
}

function rsaEncrypt(text) {
  const reversed = text.split('').reverse().join('');
  const hex = Buffer.from(reversed, 'utf8').toString('hex');
  const value = modPow(BigInt('0x' + hex), BigInt('0x' + pubKey), BigInt('0x' + modulus));
  return value.toString(16).padStart(256, '0');
}

function weapi(object) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let secretKey = '';
  for (let i = 0; i < 16; i++) secretKey += chars[crypto.randomInt(chars.length)];
  const text = JSON.stringify(object);
  const params = aesEncrypt(aesEncrypt(text, aesKey), secretKey);
  return new URLSearchParams({ params, encSecKey: rsaEncrypt(secretKey) }).toString();
}

// EAPI 加密：请求体为 AES-128-ECB(Hex) 的 params，签名路径把 /eapi/ 换成 /api/。
function eapiClientCookie(cookie) {
  const deviceId = cookieValue(cookie, 'deviceId') || cookieValue(cookie, 'sDeviceId');
  return `${cookie}; appver=9.2.85; os=android; osver=9; buildver=250418145357; versioncode=9002085; mobilename=SM-S9180; brand=samsung; resolution=1600x900; channel=netease; packageType=release; WEVNSM=1.0${deviceId ? `; deviceId=${deviceId}` : ''}`;
}

function eapiEncrypt(requestPath, object) {
  const signedPath = requestPath.replace('eapi', 'api');
  const text = JSON.stringify(object);
  const digest = crypto.createHash('md5').update(`nobody${signedPath}use${text}md5forencrypt`).digest('hex');
  const payload = `${signedPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(EAPI_KEY, 'utf8'), null);
  const params = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]).toString('hex').toUpperCase();
  return new URLSearchParams({ params }).toString();
}

function parseEapiResponse(buffer) {
  const raw = Buffer.from(buffer);
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch (e) {
    // 响应为 EAPI 密文，继续解密
  }
  try {
    const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from(EAPI_KEY, 'utf8'), null);
    let plain = Buffer.concat([decipher.update(raw), decipher.final()]);
    if (plain.length > 2 && plain[0] === 0x1f && plain[1] === 0x8b) {
      plain = zlib.gunzipSync(plain);
    }
    return JSON.parse(plain.toString('utf8'));
  } catch (e) {
    return { code: -1, msg: `EAPI 响应解析失败：${e.message}` };
  }
}

function classify(result) {
  const msg = String(result.msg || result.message || '');
  if (result.code === 200) {
    return {
      status: 'success',
      text: result.point != null
        ? `签到成功，获得 ${result.point} 点成长值/云贝`
        : '签到成功',
    };
  }
  if (result.code === -2 || /重复签到|已签到|签到过/.test(msg)) {
    return { status: 'already', text: '今日已签到（重复签到）' };
  }
  if (/登录|失效|过期|未登录|账号异常|cookie/i.test(msg) || [301, 302, 400, 401, 403].includes(result.code)) {
    return { status: 'cookie', text: `登录态失效：${msg || result.code}（请更新 Cookie）` };
  }
  return { status: 'failed', text: `签到未成功：code=${result.code} msg=${msg || '无'}` };
}

async function signInOnce(type, cookie, csrfToken) {
  const params = { type, csrf_token: csrfToken };
  const body = weapi(params);
  const resp = await fetch(`${BASE_URL}/weapi/point/dailyTask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': String(Buffer.byteLength(body)),
      'User-Agent': UA,
      'Referer': 'https://music.163.com/',
      'Origin': 'https://music.163.com',
      'Cookie': `${cookie}; os=${type === 0 ? 'android' : 'pc'}`,
    },
    body,
    signal: AbortSignal.timeout(20000),
  });
  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { status: 'failed', text: `接口返回非 JSON（HTTP ${resp.status}）：${text.slice(0, 120)}` };
  }
  return classify(json);
}

async function verifyLogin(cookie, csrfToken) {
  const body = weapi({ csrf_token: csrfToken });
  const resp = await fetch(`${BASE_URL}/weapi/nuser/account/get`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': UA,
      'Referer': 'https://music.163.com/',
      'Cookie': cookie,
    },
    body,
    signal: AbortSignal.timeout(20000),
  });
  const json = await resp.json();
  if (json.code === 200 && json.account) {
    return { ok: true, nickname: json.profile?.nickname || String(json.account.id) };
  }
  return { ok: false, text: `登录校验失败：code=${json.code}，未获取到账号信息（${json.msg || 'Cookie 无效或未登录'}）` };
}

async function signinProgress(cookie, csrfToken) {
  const body = weapi({ moduleId: SIGNIN_MODULE_ID, csrf_token: csrfToken });
  const resp = await fetch(`${BASE_URL}/weapi/act/modules/signin/v2/progress`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': UA,
      'Referer': 'https://music.163.com/',
      'Cookie': cookie,
    },
    body,
    signal: AbortSignal.timeout(20000),
  });
  return await resp.json();
}

async function vipSignInfo(cookie, csrfToken) {
  const body = weapi({ csrf_token: csrfToken });
  const resp = await fetch(`${BASE_URL}/weapi/vipnewcenter/app/user/sign/info`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': UA,
      'Referer': 'https://music.163.com/',
      'Cookie': cookie,
    },
    body,
    signal: AbortSignal.timeout(20000),
  });
  return await resp.json();
}

async function eapiPost(requestPath, extra, cookie) {
  // EAPI 请求必需字段：e_r 与 header；其余参数按各接口要求补充。
  const body = eapiEncrypt(requestPath, { e_r: true, header: '{}', ...extra });
  const resp = await fetch(`${EAPI_URL}${requestPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Accept': '*/*',
      'Accept-Encoding': 'gzip, deflate, br',
      'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
      'Connection': 'keep-alive',
      'User-Agent': EAPI_UA,
      'Referer': 'https://music.163.com',
      'Cookie': eapiClientCookie(cookie),
      'x-mam-custommark': 'okhttp',
      'x-aeapi': 'true',
      'cm_no_encrypt_native_tag_20220105': 'false',
    },
    body,
    signal: AbortSignal.timeout(20000),
  });
  return parseEapiResponse(await resp.arrayBuffer());
}

async function vipSign(cookie) {
  return eapiPost('/eapi/vip-center-bff/task/sign', { isNew: '1' }, cookie);
}

function eapiCommonParams(cookie) {
  return {
    deviceId: cookieValue(cookie, 'deviceId') || cookieValue(cookie, 'sDeviceId') || '',
    os: 'iOS',
    verifyId: 1,
  };
}

async function vipTaskList(cookie) {
  return eapiPost('/eapi/vip-center-bff/task/list', { ...eapiCommonParams(cookie), isNew: 1 }, cookie);
}

async function vipMonthPrize(cookie) {
  return eapiPost('/eapi/vipnewcenter/app/level/user/checkin/month-prize/list', eapiCommonParams(cookie), cookie);
}

function parseVipSign(json) {
  const list = json?.data || [];
  const today = list.find((item) => item.today) || null;
  return {
    signed: Boolean(today && today.recordId > 0),
    signedDays: list.filter((item) => item.recordId > 0).length,
    detail: list.map((item) => `${item.timeStr}:${item.recordId > 0 ? '已签' : '未签'}`).join(' '),
  };
}

function parseVipTaskList(json) {
  const tasks = Array.isArray(json?.data) ? json.data : [];
  const task = tasks.find((t) => (
    Number(t.missionId) === -500
    || /乐签/.test(t.mainTitle || '')
    || (/黑胶/.test(t.mainTitle || '') && /签/.test(t.mainTitle || ''))
  ));
  if (!task) return { found: false, signed: false, text: '任务列表未返回乐签条目' };
  const signed = Number(task.status) === 100 || /已打卡|已完成/.test(task.buttonText || '');
  return {
    found: true,
    signed,
    title: task.mainTitle || '',
    button: task.buttonText || '',
    daysText: task.subTitle || '',
  };
}

function parseVipMonthPrize(json) {
  const data = json?.data || {};
  return {
    totalDays: Number(data.monthCheckInTotalDay) || 0,
    todayGrowth: Number(data.todayDailyGrowth) || 0,
  };
}

// 乐签状态双重核验：任务中心状态 + 本月打卡进度为主，乐签记录接口为兜底。
// sign/info 的今日记录存在明显延迟（曾出现打卡成功后仍长时间返回 recordId=0），
// 单独依赖它会误判为未打卡，因此按公开实现的优先级改用任务中心 + 月签进度判定。
async function vipSignState(cookie, csrfToken) {
  const [recordJson, taskJson, monthJson] = await Promise.all([
    withRetry('乐签记录查询', () => vipSignInfo(cookie, csrfToken)),
    withRetry('乐签任务查询', () => vipTaskList(cookie)),
    withRetry('月签进度查询', () => vipMonthPrize(cookie)),
  ]);
  const record = parseVipSign(recordJson);
  const task = parseVipTaskList(taskJson);
  const month = parseVipMonthPrize(monthJson);
  const taskConfirmed = task.signed && month.totalDays > 0 && month.todayGrowth > 0;
  const signed = Boolean(taskConfirmed || record.signed);
  const text = `今日已打卡=${signed ? '是' : '否'}，任务中心=${task.found ? `${task.button || (task.signed ? '已完成' : '未完成')}（${task.daysText || '无天数'}${task.title ? `，${task.title}` : ''}）` : '无乐签条目'}，月签进度=${month.totalDays}天，今日成长值=${month.todayGrowth}，乐签记录=${record.signed ? '已生成' : '未生成'}（近7天${record.signedDays}天）`;
  return { signed, taskConfirmed, record, task, month, text };
}

function parseProgress(json) {
  const today = json?.data?.today || {};
  const stats = (today.todayStats || []).map((s) => ({
    description: s.description,
    currentProgress: s.currentProgress ?? null,
  }));
  const continuous = stats.find((s) => /连续签到/.test(s.description || ''));
  const weekly = stats.find((s) => /每周签到/.test(s.description || ''));
  const total = stats.find((s) => /累计签到/.test(s.description || ''));
  let days = today.todaySignedInDays ?? today.signedDays ?? today.continuousDays ?? null;
  if (days == null) days = continuous?.currentProgress ?? null;
  return { signed: Boolean(today.todaySignedIn), days, stats, today };
}

function formatProgress(info) {
  const detail = info.stats.map((s) => `${s.description.replace(/（.*?）/, '')}=${s.currentProgress ?? '?'}`).join('，');
  return `今日已签到=${info.signed ? '是' : '否'}，连签=${info.days ?? '未知'}${detail ? `（${detail}）` : ''}`;
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (e) {
    return {};
  }
}

function writeState(state) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
  } catch (e) {
    log(`状态文件写入失败：${e.message}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetry(label, fn, attempts = 3) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      log(`${label}第 ${i}/${attempts} 次失败：${e.message}${e.cause ? `（${e.cause.message || e.cause}）` : ''}`);
      if (e.noRetry) throw e;
      if (i < attempts) await sleep(1500 * i);
    }
  }
  throw lastError;
}

async function retryAction(label, fn, shouldRetry, attempts = 3) {
  let result;
  for (let i = 1; i <= attempts; i++) {
    try {
      result = await fn();
      if (!shouldRetry(result)) return result;
      log(`${label}第 ${i}/${attempts} 次未成功：${result.text || result.msg || result.message || ''}`);
    } catch (e) {
      log(`${label}第 ${i}/${attempts} 次异常：${e.message}`);
      result = { status: 'failed', text: e.message };
    }
    if (i < attempts) await sleep(2000 * i);
  }
  return result || { status: 'failed', text: '多次重试后仍未成功' };
}

// 通过 GitHub Secrets 的 updated_at 追踪 NETEASE_COOKIE 已使用天数（无需额外存储）。
// 实测 Cookie 约 7 天失效：第 5/6 天的晚间运行各推送一次提前提醒，避免断签。
async function checkCookieAgeReminder() {
  const pat = (process.env.GH_PAT || '').trim();
  if (!pat) return;
  if (new Date().getUTCHours() < 13) return; // 仅晚间那次运行提醒，避免早晚重复
  try {
    const repo = process.env.GITHUB_REPOSITORY || 'qqhsx/netease-signin';
    const resp = await fetch(`https://api.github.com/repos/${repo}/actions/secrets`, {
      headers: {
        Authorization: `Bearer ${pat}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'netease-signin',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) { log(`Cookie 年龄检查失败：HTTP ${resp.status}`); return; }
    const data = await resp.json();
    const item = (data.secrets || []).find(s => s.name === 'NETEASE_COOKIE');
    if (!item || !item.updated_at) return;
    const ageDays = Math.floor((Date.now() - new Date(item.updated_at).getTime()) / 86400000);
    log(`NETEASE_COOKIE 已使用 ${ageDays} 天`);
    if (ageDays >= 5 && ageDays <= 6) {
      await pushNotify(
        '网易云 Cookie 即将到期',
        `当前 NETEASE_COOKIE 已使用 ${ageDays} 天（实测约 7 天失效），建议尽快重新登录网页版网易云并更新 Secret NETEASE_COOKIE，以免断签。`
      );
    }
  } catch (e) {
    log(`Cookie 年龄检查异常：${e.message}`);
  }
}

async function main() {
  log(process.argv.includes('--probe') ? '===== 网易云音乐签到状态查询 =====' : '===== 网易云音乐签到开始 =====');
  let cookie, csrfToken;
  try {
    cookie = readCookie();
    csrfToken = cookieValue(cookie, '__csrf');
  } catch (e) {
    log(`错误：${e.message}`);
    await pushNotify('网易云签到：需要更新 Cookie', `签到未能开始：${e.message}`);
    process.exitCode = 2;
    return;
  }

  try {
    const login = await withRetry('登录校验', () => verifyLogin(cookie, csrfToken));
    if (!login.ok) {
      log(login.text);
      const hint = '请重新登录网页版网易云音乐并更新 Cookie（云端更新 Secret NETEASE_COOKIE）。';
      log(hint);
      await pushNotify('网易云签到失败：登录失效', `${login.text}\n\n${hint}`);
      process.exitCode = 2;
      return;
    }
    log(`账号登录正常：${login.nickname}`);

    const rawIndex = process.argv.indexOf('--raw');
    if (rawIndex !== -1) {
      const endpoint = '/' + String(process.argv[rawIndex + 1] || '').replace(/^\/+/, '');
      log(`原始查询：${BASE_URL}${endpoint}`);
      const resp = await fetch(`${BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': UA,
          'Referer': 'https://music.163.com/',
          'Cookie': cookie,
        },
        body: weapi({ csrf_token: csrfToken }),
        signal: AbortSignal.timeout(20000),
      });
      console.log(await resp.text());
      return;
    }

    const rawEapiIndex = process.argv.indexOf('--raw-eapi');
    if (rawEapiIndex !== -1) {
      const requestPath = '/' + String(process.argv[rawEapiIndex + 1] || '').replace(/^\/+/, '').replace(/^api\//, 'eapi/');
      log(`EAPI 原始查询：${EAPI_URL}${requestPath}`);
      let extra = {};
      try {
        const rawExtra = process.argv[rawEapiIndex + 2];
        if (rawExtra) extra = JSON.parse(rawExtra);
      } catch (e) {
        log(`EAPI 附加参数解析失败：${e.message}`);
      }
      const body = eapiEncrypt(requestPath, { e_r: true, header: '{}', ...extra });
      const resp = await fetch(`${EAPI_URL}${requestPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Accept': '*/*',
          'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
          'User-Agent': EAPI_UA,
          'Referer': 'https://music.163.com',
          'Cookie': eapiClientCookie(cookie),
          'x-mam-custommark': 'okhttp',
          'x-aeapi': 'true',
          'cm_no_encrypt_native_tag_20220105': 'false',
        },
        body,
        signal: AbortSignal.timeout(20000),
      });
      console.log(JSON.stringify(parseEapiResponse(await resp.arrayBuffer()), null, 2));
      return;
    }

    if (process.argv.includes('--probe')) {
      const before = parseProgress(await withRetry('云贝状态查询', () => signinProgress(cookie, csrfToken)));
      log(`云贝签到（左）：${formatProgress(before)}`);
      const vip = await vipSignState(cookie, csrfToken);
      log(`黑胶乐签（右）：${vip.text}`);
      console.log(JSON.stringify({ yunbei: before.today, vipSign: vip.record.detail, task: vip.task, month: vip.month }, null, 2));
      await pushNotify(
        `网易云签到状态：${before.signed && vip.signed ? '均已完成' : '有未完成项'}`,
        `${login.nickname}\n云贝签到：${formatProgress(before)}\n黑胶乐签：${vip.text}`,
      );
      return;
    }

    let before = null;
    let vipBefore = null;
    try {
      before = parseProgress(await withRetry('签到前云贝状态查询', () => signinProgress(cookie, csrfToken)));
      log(`签到前云贝签到（左）：${formatProgress(before)}`);
    } catch (e) {
      log(`签到前云贝状态读取失败：${e.message}`);
    }
    try {
      vipBefore = await vipSignState(cookie, csrfToken);
      log(`签到前黑胶乐签（右）：${vipBefore.text}`);
    } catch (e) {
      log(`签到前乐签状态读取失败：${e.message}`);
    }

    const outcomes = [];
    for (const type of [0, 1]) {
      const label = type === 0 ? '手机端' : '桌面端';
      try {
        const outcome = await retryAction(
          `${label}签到`,
          () => signInOnce(type, cookie, csrfToken),
          (r) => r.status === 'failed' && !/cookie/i.test(r.text || ''),
        );
        outcomes.push(outcome);
        log(`${label}签到：${outcome.text}`);
      } catch (e) {
        outcomes.push({ status: 'failed', text: e.message });
        log(`${label}签到异常：${e.message}`);
      }
      await sleep(1500);
    }

    // 右侧「黑胶乐签」是另一套打卡，需要单独调用；任务中心已确认打卡时跳过重复请求
    if (vipBefore?.signed) {
      log('黑胶乐签打卡：签到前已确认今日打卡，跳过重复打卡。');
    } else {
      try {
        const vipResult = await retryAction(
          '黑胶乐签打卡',
          () => vipSign(cookie),
          (r) => Number(r.code) !== 200,
        );
        const vipMsg = vipResult.msg || vipResult.message || vipResult.text || '无提示';
        log(`黑胶乐签打卡接口：code=${vipResult.code}，data=${JSON.stringify(vipResult.data ?? null)}，${vipMsg}`);
      } catch (e) {
        log(`黑胶乐签打卡异常：${e.message}`);
      }
    }

    // 关键：用等级页对应的签到模块复查，而不是只看签到接口的返回值
    let after = null;
    let vipAfter = null;
    try {
      await sleep(1200);
      after = parseProgress(await withRetry('签到后云贝状态查询', () => signinProgress(cookie, csrfToken)));
      log(`签到后云贝签到（左）：${formatProgress(after)}`);
    } catch (e) {
      log(`签到后云贝状态读取失败：${e.message}`);
    }
    try {
      vipAfter = await vipSignState(cookie, csrfToken);
      log(`签到后黑胶乐签（右）：${vipAfter.text}`);
    } catch (e) {
      log(`签到后乐签状态读取失败：${e.message}`);
    }

    let leftOk = Boolean(after?.signed || (after && before?.signed));
    let rightOk = Boolean(vipAfter?.signed || (vipAfter && vipBefore?.signed));
    log(leftOk ? '云贝签到核验通过：接口确认今日已签到。' : '云贝签到核验未通过：接口仍显示今日未签到。');
    log(rightOk ? '黑胶乐签核验通过：接口确认今日已打卡。' : '黑胶乐签核验未通过：接口仍显示今日未打卡。');

    if (!leftOk || !rightOk) {
      log('检测到未完成项，30 秒后自动补签一次。');
      await sleep(30000);
      if (!leftOk) {
        try {
          const r = await retryAction('云贝自动补签', () => signInOnce(1, cookie, csrfToken), (x) => x.status === 'failed');
          log(`云贝自动补签：${r.text}`);
        } catch (e) {
          log(`云贝自动补签异常：${e.message}`);
        }
      }
      if (!rightOk) {
        try {
          const r = await retryAction('黑胶乐签自动补签', () => vipSign(cookie), (x) => Number(x.code) !== 200);
          log(`黑胶乐签自动补签：code=${r.code}，data=${JSON.stringify(r.data ?? null)}`);
        } catch (e) {
          log(`黑胶乐签自动补签异常：${e.message}`);
        }
      }
      await sleep(2000);
      try {
        after = parseProgress(await withRetry('补签后云贝状态查询', () => signinProgress(cookie, csrfToken)));
        log(`补签后云贝签到（左）：${formatProgress(after)}`);
      } catch (e) {
        log(`补签后云贝状态读取失败：${e.message}`);
      }
      try {
        vipAfter = await vipSignState(cookie, csrfToken);
        log(`补签后黑胶乐签（右）：${vipAfter.text}`);
      } catch (e) {
        log(`补签后乐签状态读取失败：${e.message}`);
      }
      leftOk = Boolean(after?.signed || (after && before?.signed));
      rightOk = Boolean(vipAfter?.signed || (vipAfter && vipBefore?.signed));
      log(`补签后最终核验：云贝签到=${leftOk ? '通过' : '未通过'}，黑胶乐签=${rightOk ? '通过' : '未通过'}`);
    }

    writeState({
      date: new Date().toISOString().slice(0, 10),
      beforeSignIn: before ? { signed: before.signed, days: before.days, stats: before.stats } : null,
      afterSignIn: after ? { signed: after.signed, days: after.days, stats: after.stats } : null,
      vipSignBefore: vipBefore ? { signed: vipBefore.signed, task: vipBefore.task, month: vipBefore.month, record: { signed: vipBefore.record.signed, signedDays: vipBefore.record.signedDays } } : null,
      vipSignAfter: vipAfter ? { signed: vipAfter.signed, task: vipAfter.task, month: vipAfter.month, record: { signed: vipAfter.record.signed, signedDays: vipAfter.record.signedDays } } : null,
      verified: { yunbei: leftOk, vipSign: rightOk },
      note: '左侧来自 /weapi/act/modules/signin/v2/progress；右侧以 /eapi/vip-center-bff/task/list + /eapi/vipnewcenter/app/level/user/checkin/month-prize/list 为主，/eapi/vipnewcenter/app/user/sign/info 为兜底（该记录接口存在延迟）',
    });

    const summary = [
      `账号：${login.nickname}`,
      `云贝签到：${leftOk ? '已完成' : '未完成'}${after ? `（${formatProgress(after)}）` : ''}`,
      `黑胶乐签：${rightOk ? '已完成' : '未完成'}${vipAfter ? `（${vipAfter.text}）` : ''}`,
    ].join('\n');
    if (leftOk && rightOk) {
      log('签到流程结束，两项均已确认完成。');
      await pushNotify('网易云签到成功', summary);
      await checkCookieAgeReminder();
      process.exitCode = 0;
    } else {
      log('签到流程结束，仍有未完成项，需要关注日志。');
      await pushNotify('网易云签到部分失败', summary);
      await checkCookieAgeReminder();
      process.exitCode = 1;
    }
  } catch (e) {
    const msg = `未预期的错误：${e.stack || e.message}${e.cause ? ` | cause: ${e.cause.message || e.cause}` : ''}`;
    log(msg);
    await pushNotify('网易云签到异常', msg);
    process.exitCode = 1;
  }
}

main();
