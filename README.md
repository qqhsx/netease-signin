# 网易云音乐每日签到（云贝签到 + 黑胶乐签）

通过 GitHub Actions 每天自动完成网易云音乐等级页「每日签到」里的两块：

- 左侧云贝签到：累计 / 每周 / 连续签到天数
- 右侧黑胶乐签：VIP 每日打卡

脚本会在签到前后各查一次状态，只有接口确认「今日已签到 / 今日已打卡」才算成功；网络异常会自动重试，首次核验失败会自动补签一次。

## 配置

1. 在仓库 Settings → Secrets and variables → Actions → New repository secret 添加：
   - Name: `NETEASE_COOKIE`
   - Secret: 浏览器登录后从 Network 复制的完整 Cookie（必须包含 `MUSIC_U` 和 `__csrf`）

2. Actions 页面点击 **I want to confirm the workflow is safe** / Enable workflows（首次使用时）。

3. 可点 Actions → 选择本工作流 → **Run workflow** 手动测试。

## 定时

- 北京时间 08:00 自动签到
- 北京时间 21:00 再跑一次，用于补签和复查

GitHub Actions 使用 UTC 时间，且高峰期可能延迟几分钟，属正常现象。

## Cookie 过期

Cookie 通常几周到几个月失效。失效时 Actions 会失败，日志会提示登录态失效。重新登录网页版网易云音乐，复制新的完整 Cookie，更新 `NETEASE_COOKIE` 这个 Secret 即可。

## 安全说明

- Cookie 只作为仓库 Secret 保存，不会出现在代码或提交记录里。
- 本项目只做日常签到，不刷歌、不绕过风控。
