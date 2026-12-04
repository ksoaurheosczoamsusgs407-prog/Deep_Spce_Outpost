# 模块与后端边界

原型采用“服务端真实宇宙 → 观测接口 → 玩家记录 → 玩家公式预测”单向信息链。前端没有目标初始位置、目标速度或物理快照接口。星图不直接消费观测视野，更不读取真实宇宙。

| 模块 | 职责 |
| --- | --- |
| `server/physics.js` | 独立站体与目标位置、速度；统一参考系快照；单调时钟、暂停与倍率 |
| `server/sensors.js` | 视场投影、确定性可见与瞄准条件、归零、同一时刻测量 |
| `server/index.js` | Node HTTP 服务、内存会话、JSON 接口和静态文件访问边界；仅托管 `public/` |
| `public/api.js` | 客户端观测服务适配器，将请求细节与界面分开 |
| `public/core/expression.js` | 受限数学词法/语法解析、变量、时间函数；不使用 `eval` 或 `Function` |
| `public/core/records.js` | 玩家标记、多个历史点、原始测量关联、手工连接、公式绑定及序列化 |
| `public/core/terminal.js` | 数学命令与显式星图导入；不会自动推导坐标、速度或预测 |
| `public/ui/observation.js` | 根据可见画面投影绘制舷窗；手动视线交互 |
| `public/ui/starmap.js` | 仅根据历史记录和玩家公式绘制三维星图 |
| `public/app.js` | 界面状态、请求顺序、场景隔离、本地保存与交互联动 |

## HTTP 合约

请求与响应使用 JSON；失败返回 `{ "error": "说明" }` 及相应 HTTP 状态。POST 请求使用 `Content-Type: application/json`，请求体限制为 16 KB。浏览器以 HttpOnly、SameSite=Strict Cookie 选择自己的模拟会话。

| 方法与路径 | 输入 | 输出与影响 |
| --- | --- | --- |
| `GET /api/state` | 无 | 模拟时间、暂停/倍率、场景编号、本站速度、仪器方向/零点、可见目标的屏幕投影；不含目标位置或速度 |
| `POST /api/aim` | `{azimuth,elevation}` | 手动改变视线，返回公开状态 |
| `POST /api/zero` | `{axis:"azimuth"}`，或 `elevation`、`both`、`reset` | 只改变显示零点，返回公开状态 |
| `POST /api/measure` | `{}` | 成功时返回 id、time、distance、azimuth、elevation、zeroAzimuth、zeroElevation、displayAzimuth、displayElevation；失败不生成读数 |
| `POST /api/time` | `{paused:true}` 或 `{rate:5}`，也可同时传入 | 先按旧倍率结算已流逝时间，再应用控制 |
| `POST /api/reset` | `{}` | 建立新场景，前端据新场景编号清空旧测量、公式和星图 |

所有请求在读取或改变场景前结算墙钟流逝；暂停期间不增加模拟时间。浏览器停止轮询后，再次请求仍能得到正确推进后的宇宙。预测操作只调用本地公式求值，完全不发送时间推进命令。

## 后续扩展位置

接入游戏引擎时，保留观测接口合约，将 `physics.js` 替换为引擎世界适配器；观测传感器仍必须在权威后端形成同一时刻的快照。前端可独立替换舷窗和星图渲染，不能因此获得目标真值。

持久化时，将内存会话仓库替换为数据库或独立模拟服务，并为世界、时间、玩家记录和公式建立同一场景版本。当前 localStorage 只是原型会话恢复，不承担后端存档。多实例部署还需要共享会话与权威时钟，当前代码不宣称具备这些能力。

Dockerfile 提供单 Node 进程打包入口；反向代理将页面和 API 保持同源。未来任务、设备与自动控制只能通过明确的新命令接口申请动作，不能让数学表达式执行任意代码，也不能把未确定机制默认并入现有模拟。
