# 凑个十

手机竖屏合十消除游戏。拖动框选 10 列 × 16 行棋盘里的数字，合计为 10 时松开即可消除。每消除一格得一分，每局 120 秒。

[在线试玩](https://cougeshi-teamgame.actualcookie65.chatgpt.site/)

- **自由练习**免登录，每局生成一张可解棋盘，可以重开、暂停或提示。
- **每日挑战**使用游戏自己的用户名和密码。北京时间零点更新棋盘，同一天开局的账号共享棋盘，且每个账号只有一局。刷新或换设备登录可以继续同一局，倒计时不会暂停。
- **今日排行榜**显示注册时选定的用户名和头像，按分数降序排列。分数相同时，先拿到该分数的玩家排在前面。每次消除都由服务端计分。

## 本地运行

只试玩自由练习时，可在项目根目录运行 `python3 -m http.server 8080`，打开 [localhost:8080](http://localhost:8080)。

完整功能由 Worker 和 D1 提供。使用 Node.js 22.13 或更新版本运行 `npm ci`、`npm test` 和 `npm run build`。构建产物位于 `dist/server/index.js`。部署时需要 `DB` 数据库绑定并应用 `drizzle/` 下的迁移。发布站点的配置位于 `.openai/hosting.json`。

## 上游与许可

游戏引擎基于 [weizixiao/fruit-box-game](https://github.com/weizixiao/fruit-box-game)，保留 [MIT 许可证](LICENSE)和上游的 [算法说明](docs/ALGORITHM.md)。
