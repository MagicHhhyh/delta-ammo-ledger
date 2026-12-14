# 后续 API 接入

2026-12-14 补充：Moligod 的 `.300 BLK FMJ` 使用来源名“紫.300BLK”、item_id 1351，详情接口 `https://moligod.com/api/market/item-detail?item_id=1351` 返回 object_id `37280400001`、4级、.300口径。对应独立于4级 TIV（item_id 24944）。软件只为本地 `300blk4-1222` 配置这一明确别名，同时核对来源编号、名称、口径与等级，不将所有同色 .300 型号合并。来源详情和本地资料的适用枪械均为 K437、MCX LT，工作台产物为180发、Lv2/3。

文档入口：https://work-api.apifox.cn/

2026-12-14 已核对：

- 服务开通和 Token：https://work-api.apifox.cn/8352576m0
- 单个物品详情：https://work-api.apifox.cn/543460378e0
- 全物品列表 Pro：https://work-api.apifox.cn/430950905e0 （文档标记开发中）

单个物品接口 `GET https://orzice.com/workApi/v1/sjz_api/item_info` 提供物品名称、等级、价格等市场资料。全物品 Pro 文档区分 `oid`（第三代数据 ID）与旧 `id`，将来应建立独立映射表，不能直接把当前资料库字符串 ID 当作 API 物品编号。

调用需用户开通服务并提供专属 Token，且存在调用资源扣费。当前未请求这些付费接口，也未创建虚假的在线行情数据。后续应在主进程或服务端请求、缓存和限流，避免 Token 进入渲染进程与日志。

行情不等于用户真实成交。即便后续接入行情，购入成本、卖出收入、实际手续费仍应以实际交易为准。自动记录个人交易还需要独立的交易记录来源；已查看的物品/行情接口本身不能证明玩家实际购入或卖出。

当前已经分离：`catalog.json` 资料库、`ledger.js` 成本规则、`market.js` 行情读取与缓存、`main.js` 数据存取和 IPC、`renderer.js` 手动录入界面。后续适配器应输出标准 purchase/sale 命令，经相同库存、日期和金额校验后记账。

v1.1.0 已接入 Moligod 页面使用的公开行情快照：`https://moligod.com/api/market/ammo-catalog`。仅使用未登录即可读取的资料，不复用登录状态或破解私有数据协议。该响应使用 `x-ammo-catalog-wire: gzip` 标识标准 gzip 内容，应用在主进程限量读取和解压。轮询间隔一分钟，网络超时十秒，失效时展示带时间的缓存。来源接口可能调整，适配逻辑独立于成本核算。
