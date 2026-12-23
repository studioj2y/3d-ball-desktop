# Shio-oto Diorama · 仓库级 Agent 协作规则

每次在本仓库开启新会话（尤其是跨电脑切换后），请按以下规则执行：

1. **新会话先读交接文档**：开始任务前优先读取仓库根目录 [HANDOFF.md](./HANDOFF.md)，对齐当前分支状态、最新已完成项、Demo 锁定版本与下一步优先事项。
2. **变更后同步更新交接文档**：每次完成功能/修复并通过验证后、执行 `git push` 前：
   - 更新 `HANDOFF.md` 中的「当前进度与本轮完成项」与「下一步优先事项」；
   - 运行 `node scripts/update_handoff.mjs --test-summary "<最新验证结果>"` 刷新自动快照块，并与代码变更一起提交推送，确保另一台电脑 `git pull` 即获得最新上下文。
3. **打包与模块规范**：
   - 所有 JS 导出必须使用行内 `export function / const / class`，禁止使用文件末尾独立 `export { ... };`。
   - 新增共享 JS 模块必须按依赖顺序同时注册到 `build_standalone.py` 的 `JS_ORDER_3D` 与 `JS_ORDER_SS`，避免顶层同名符号。
   - 修改平台存储或版本边界时，保持 `js/platformAdapter.js` 与 `js/editionConfig.js` 的清晰分层，Demo 构建必须保留构建期资源裁剪与 `shiooto_demo_` 独立存档前缀。
4. **产品与渲染红线**：
   - 保持零数值治愈箱庭定位（不引入货币/评分/数值条）。
   - 严禁将 PMREM `envMap` 赋给 `MeshLambertMaterial`；所有特效网格保持 `castShadow = false`、`receiveShadow = false`、`depthWrite = false`、`raycast = () => {}`。
   - Windows PowerShell 5.1 命令使用 `;` 与 `$LASTEXITCODE` 检查，不使用 `&&` / `||`。
5. **发布前验证底线**：
   - 单元测试：`node --test tests\*.test.mjs` 全部通过；
   - 涉及渲染/打包改动时运行 `python scripts/build_web_releases.py` 与 `node scripts/smoke_test.mjs --standalone --strict-metrics` 确认 0 报错、0 视觉警告。
