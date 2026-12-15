# 网易云音乐每日签到（云贝签到 + 黑胶乐签）

用 GitHub Actions 每天自动完成网易云音乐等级页「每日签到」里的两块：

- **左侧 · 云贝签到**：累计 / 每周 / 连续签到天数
- **右侧 · 黑胶乐签**：VIP 每日打卡

脚本会在签到前后各查一次状态，只有接口确认「今日已签到 / 今日已打卡」才算成功；网络异常会自动重试，首次核验失败会自动补签一次。

## 工作原理

1. 查询签到前状态（云贝签到 + 黑胶乐签）
2. 手机端签到（`type=0`）与桌面端签到（`type=1`）— 真正产生云贝的是桌面端
3. 黑胶乐签打卡（独立的 VIP 接口）
4. 再次查询状态核验，只认接口返回的「今日已完成」

## 配置

在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| Secret | 说明 |
| --- | --- |
| `NETEASE_COOKIE` | 浏览器登录后从 Network 复制的完整 Cookie，**必须包含 `MUSIC_U` 和 `__csrf`** |
| `SERVERCHAN_SENDKEY` | Server酱 SendKey（`SCT` 开头），用于把签到结果推送到微信。不填则不推送。 |

获取 Cookie 的方法：

1. 浏览器打开 https://music.163.com 并登录
2. 按 `F12` → Network（网络）→ 刷新页面
3. 点任意一个发往 `music.163.com` 的请求 → Headers 里复制整段 `Cookie:` 的值
4. 填入仓库 Secret `NETEASE_COOKIE`

> 脚本也支持 `NETEASE_PHONE` / `NETEASE_PASSWORD` 账号密码登录，但**不推荐**：GitHub Actions 等机房 IP 会触发网易风控（`code=8810 您当前的网络环境存在安全风险`），本地云主机同样如此。实测账号密码登录不可用，只能走 Cookie。

> `/weapi/login/token/refresh` 实测无法续期：接口返回 `code=200`，但不会下发新的 `MUSIC_U`，因此 Cookie 过期后必须重新登录复制，没有自动续期办法。

## 定时

- 北京时间 **08:00** 自动签到
- 北京时间 **21:00** 再跑一次，用于复查和补签
- 也可在 Actions 页面点 **Run workflow** 手动触发

GitHub Actions 使用 UTC 时间，高峰期可能延迟几分钟，属正常现象。

## 微信推送（Server酱）

配置 `SERVERCHAN_SENDKEY` 后，每次运行都会推送结果到微信：

- 签到成功 / 部分失败 / 登录失效 / Cookie 未配置，都会推送对应消息
- `--probe` 状态查询也会推送当前签到状态
- 推送内容含账号、云贝签到与黑胶乐签的核验结果，并附最近 40 行运行日志
- 推送失败只记日志，不影响签到本身

SendKey 在 https://sct.ftqq.com/sendkey 用微信扫码生成，免费额度每天 5 条（本项目每天 2 次运行，够用）。SendKey 只作为 Secret 保存，不会出现在代码或日志里。

## 本地运行（可选）

```bash
# 把 Cookie 写到脚本同目录的 netease-cookie.txt（第一行整段 Cookie）
node netease-signin.js          # 签到并核验
node netease-signin.js --probe  # 只查询状态，不签到

# 本地也要推送时，设置环境变量即可（不写进文件）
SERVERCHAN_SENDKEY=你的SendKey node netease-signin.js
```

日志写入 `netease-signin.log`，签到天数记录到 `netease-signin-state.json`。

## Cookie 过期

Cookie 一般几周到几个月会过期。过期时 Actions 日志会提示「Cookie 无效或未登录」，按上面的方法重新从浏览器复制完整 Cookie，更新 Secret `NETEASE_COOKIE` 即可。

## 安全说明

- Cookie 只作为仓库 Secret 保存，不会出现在代码或提交记录里。
- Cookie 等同于账号登录凭证，请不要在公开场合转发。
- 本项目只做日常签到，不刷歌、不绕过登录或风控。
