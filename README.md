# 网易云音乐每日签到（云贝签到 + 黑胶乐签）

通过 GitHub Actions 每天自动完成网易云音乐等级页「每日签到」里的两块：

- 左侧云贝签到：累计 / 每周 / 连续签到天数
- 右侧黑胶乐签：VIP 每日打卡

脚本会在签到前后各查一次状态，只有接口确认「今日已签到 / 今日已打卡」才算成功；网络异常会自动重试，首次核验失败会自动补签一次。

## 推荐方式：手机号 + 密码登录（无需维护 Cookie）

在仓库 Settings → Secrets and variables → Actions → New repository secret 添加：

- `NETEASE_PHONE`：手机号
- `NETEASE_PASSWORD`：密码（明文填入即可，脚本内部会做 MD5；GitHub Secret 本身加密存储）

脚本每次运行时先用这两个 Secret 登录，在内存中拿到当日有效 Cookie 完成签到。这样就不会再遇到 Cookie 隔几天就过期的问题。

如果登录触发短信验证码，自动登录会失败并在日志里提示；这种情况需要改用下面的 Cookie 方式。

## 备用方式：Cookie

- Name: `NETEASE_COOKIE`
- Secret: 浏览器登录后从 Network 复制的完整 Cookie（必须包含 `MUSIC_U` 和 `__csrf`）

只有没有配置手机号/密码，或账号登录失败时，才会回退到 Cookie。

## 定时

- 北京时间 08:00 自动签到
- 北京时间 21:00 再跑一次，用于补签和复查
- 也可在 Actions 页面点 **Run workflow** 手动测试

GitHub Actions 使用 UTC 时间，高峰期可能延迟几分钟，属正常现象。

## 安全说明

- 账号密码与 Cookie 只作为仓库 Secret 保存，不会出现在代码或提交记录里。
- 本项目只做日常签到，不刷歌、不绕过风控。
