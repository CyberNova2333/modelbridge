# 浏览器本地演示

[公开演示](https://modelbridge.cbnv.me/)复用 ModelBridge 的实际管理界面，让读者在部署网关前体验账号管理、模型映射、演示密钥和协议转换。页面持续显示“演示模式 / 样例数据”：账号名称、端点、密钥和用量均为原创虚构样例，界面不会连接供应商、提供真实 API 或执行模型推理。使用说明位于[统一文档站](https://docs.cbnv.me/modelbridge/)。

## 可以操作什么

概览展示固定样例统计与图表。账号页可以新增、重命名、启停和删除样例；供应商、模型列表沿用原表单，凭据与端点固定为演示占位值。“校验样例”调用共享核心的账号归一化规则，只检查格式，不验证真实权限或网络连通性。模型映射与密钥页沿用原管理 API 的处理逻辑；生成的密钥以 `demo-local-` 开头，不能用于任何真实服务。

“协议转换”页把五组固定原创输入交给共享转换函数，显示输入与实际输出结构。覆盖 OpenAI、Anthropic、Gemini 之间的请求表示、工具定义，以及 Anthropic 无法保证 `seed` 时的明确拒绝。这里没有生成回答、执行工具或发送模型请求；它不是对全部模型、参数和流式响应的兼容认证。

修改只写入此浏览器的 `modelbridge.demo.v1.` 命名空间。刷新后恢复账号、映射和演示密钥；“恢复样例”清理本演示配置及用量缓存，不清理其他应用的数据。浏览器禁止存储时会显示限制，当前页仍可编辑，刷新不保证保留。读取到损坏或非演示配置时重新使用样例。请勿在名称、模型等可编辑字段填写私人资料。

## 共享实现与拒绝边界

[构建器](../../tools/build-public-demo.mjs)从原 `_worker.js` 调用 `handleAdminPage`，导出实际 HTML、样式和三个脚本；[启动适配器](../../demo/boot.mjs)初始化本地状态并增加演示提示、协议页和固定字段。生产 Worker、生产登录和平台部署构建不为演示修改。

[本地传输层](../../demo/transport.mjs)复用 `createGateway` 与 `GatewayStateStore`。它在内存中完成共享核心的真实登录流程，从内部状态响应获取会话令牌，再将该令牌交给核心原有认证校验。浏览器会过滤原生 Request/Response 的 Cookie/Set-Cookie，因此适配器仅为内存请求提供本地 Headers；令牌不成为浏览器 Cookie，也不写入持久化存储。这不是公开登录接口或认证绕过。

只有账号、演示密钥、映射、固定用量与样例格式校验可被调用。输入和恢复存储均限制字段、长度及数量，拒绝真实凭据、自定义远端地址、OAuth 和非演示密钥。未知方法、路径、查询和外部来源失败关闭；上游注入的 fetch 始终拒绝。全局演示 fetch 不保留原生网络回退，CSP 另设置 `connect-src 'none'`。浏览器只加载同源静态脚本、样式及内联图形；原界面所需的内联样式仍允许。

静态导出把三个内联脚本提取为同源文件，删除运行期随机 nonce，主页面不包含内联脚本和事件属性。产物中没有 Worker 入口、云端状态绑定、生产 Secret 或可调用的后端。完整共享核心作为浏览器模块分发，用于本地管理与纯转换；它不会由 Pages 作为服务器执行。

## 构建、版本与许可

根项目没有新增运行期 npm 依赖。使用 Node.js 24+：

```sh
node --test tests/public-demo.test.mjs
node tools/build-public-demo.mjs --out /absolute/path/to/new-site
```

输出目录必须不存在，不能覆盖源码。开发构建明确标注 `testBuild: true`；`--release` 必须来自干净的完整 Git 提交，并在 GitHub 中核对 `GITHUB_SHA`。`demo-info.json` 记录精确源码、共享核心摘要、演示模式和网络边界；`demo-assets.json` 列出其余每个产物的字节数和 SHA-256，明确排除清单自身。

`licenses/` 保留完整项目 LICENSE、NOTICE、上游 MIT 文本、资产清单、附加条款及工程实施指南，并链接到本次精确源码。演示新增样例、适配器与测试依项目原有许可分发，不改变第三方许可或授权范围。

## 发布与旧文档入口

[独立手动 Pages 工作流](../../.github/workflows/demo-pages.yml)仅允许 main：先运行原业务回归与平台构建，再构建完整演示、运行真实浏览器操作，最后上传整个站点产物。`skip_deploy` 仅保留构建验证。既有 `docs-pages.yml` 继续生成统一文档快照，不部署或覆盖演示站。

项目根域显示演示；源仓库中已知的旧 `/docs/`、`/en/` 及其他文档页面跳转到对应的统一文档页面。目标固定，脚本仅复制 query/hash，不接受外部跳转目标；canonical、可点击备用链接和无 JavaScript 刷新仍指向同一固定目标。禁用 JavaScript 时无法动态复制 query/hash。未知路径保持 404，不统一伪装成文档首页。

统一文档主题尊重明确中文或英文路径，只有去除真实项目 base 后的中立根首页按保存或浏览器偏好选语言；其他项目路径不改写共享偏好。语言菜单只为同项目的精确对应页面补回遗漏的 query，保留目标 hash 和原路由拒绝/历史行为，普通导航和目标自带查询不改写。

可使用已安装的 Playwright，或工作流固定的测试工具运行：

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
  node tools/test-public-demo-browser.mjs \
  --site /absolute/path/to/new-site \
  --source <full-source-commit> \
  --evidence /absolute/path/to/evidence
```

上线后将 `--site` 改为 `--url https://modelbridge.cbnv.me`。验收覆盖实际控制台交互、深浅主题、窄屏、横屏、刷新恢复、存储拒绝、协议拒绝、资源加载及网络边界。手机尺寸和触控由浏览器模拟，不等同于实体手机、真实供应商权限或推理质量验收。实际执行结果归[同步记录](../change-log.md)；本页不预先声明部署成功。
