# 凑个十

手机竖屏合十消除游戏。可以从 10 列 × 16 行棋盘上的空白处开始拖动，框内数字合计为 10 时松开即可消除。每消除一格得一分，每局 90 秒。

[在线试玩](https://teamgame-production.up.railway.app/)

Railway 新站使用独立的账号和排行榜。原有账号与成绩保留在 [旧站](https://cougeshi-teamgame.actualcookie65.chatgpt.site/)。

- **自由练习**免登录，每局生成一张可解棋盘，可以重开、暂停或提示。今日最高和历史最高分别显示个人纪录及全服纪录。游客的个人纪录存于本机，登录后的新成绩由服务器核对后参与全服纪录。
- **每日挑战**北京时间 00:00 和 12:00 自动换场，每场所有玩家使用同一棋盘，每个账号每场一局。刷新或换设备登录可以继续同一局，倒计时不会暂停。
- **本轮排行榜**展示前三名、前 50 名列表和自己的实际名次。分数相同时，局内达到该分数用时更短的玩家排在前面。每次消除都由服务端计分。
- **往期排行**通过「查看轮次」选择，包含重置前归档的战绩。登录后可在选中的轮次中查看自己的成绩。
- **累计荣誉**统计已经结算的每日挑战，包括重置前归档的轮次。每场至少两位玩家得分时，第一名和最后一名分别计入夺冠王和吊车尾。出勤王按有得分的参赛天数累计。
- **声音设置**可以分别启停消除音效和循环背景音乐。

## 本地运行

只试玩自由练习时，可在项目根目录运行 `python3 -m http.server 8080`，打开 [localhost:8080](http://localhost:8080)。

使用 Node.js 22.13 或更新版本依次运行 `npm ci`、`npm test`、`npm run build` 和 `npm start`，可在本地试玩完整功能。账号和每日挑战保存在 `.local/cougeshi.sqlite`。

## 自有服务器部署

使用 HTTPS 域名和反向代理，将请求转发到同一台机器上的 Node 服务。构建完成后，以 `PUBLIC_ORIGIN=https://游戏域名 DATABASE_PATH=/持久化目录/cougeshi.sqlite PORT=8080 npm start` 启动。服务默认只监听 `127.0.0.1`。若反向代理重写 `X-Real-IP`，设置 `TRUST_PROXY=1` 可按访客地址限制登录和注册请求。数据库迁移会在启动时自动应用。切换已有线上站点前，先导入原有账号、棋盘与对局数据。

使用 Worker 托管时，构建产物位于 `dist/server/index.js`，需要 `DB` 数据库绑定并应用 `drizzle/` 下的迁移。原托管配置位于 `.openai/hosting.json`。

### Railway

在 Railway 连接本仓库，用 Railpack 运行构建和启动脚本。为服务生成公开域名，并挂载持久卷（例如 `/data`）。游戏自动从平台变量取得 HTTPS 地址、端口和卷路径，将 SQLite 数据库存入挂载卷。使用单个实例，健康检查可设为 `/api/daily`。

从旧站迁移时，使用私有快照导入 `accounts`、`daily_boards` 和 `daily_attempts` 三张表。快照为 JSON 对象，键为表名，值为包含完整字段的行数组。停止目标服务后，运行 `npm run import-data -- /data/cougeshi.sqlite < private-snapshot.json` 导入空数据库。快照包含密码哈希，应通过私有通道传输。原账号可用同一密码重新登录。

## 上游与许可

游戏引擎基于 [weizixiao/fruit-box-game](https://github.com/weizixiao/fruit-box-game)，保留 [MIT 许可证](LICENSE)和上游的 [算法说明](docs/ALGORITHM.md)。
