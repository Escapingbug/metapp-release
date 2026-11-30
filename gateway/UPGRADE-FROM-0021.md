# Metapp NAS Gateway 22 修正版

这是现有 Linux amd64 21 版的稳定升级。保留原绿联 Docker 项目、Matrix 登录、设备配对和 Office 资料。内部版本标识为 `metapp-gateway-0.1.0.0024-amd64`。

更新下载约 6.8 MiB 的签名发布文件，再由 NAS 按冻结锁文件安装生产依赖。Node 使用容器现有版本，Matrix 原生库在摘要匹配时复用。DeepSeek Harness、Kimi 和 Codex 由用户另行安装，Gateway 升级无需 AI 账号。

在原 `workstation` 容器终端执行：

```sh
node -e 'fetch("https://escapingbug.github.io/metapp-release/gateway-installers/0.1.0.0024/install-gateway-release.mjs").then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);const b=Buffer.from(await r.arrayBuffer());if(require("node:crypto").createHash("sha256").update(b).digest("hex")!=="e28926486ead24c2a32dac2a779274815af8aea399f4c6ea1b544e5500ec2278")throw Error("SHA-256 mismatch");require("node:fs").writeFileSync("/tmp/install-gateway-release.mjs",b)})'
node /tmp/install-gateway-release.mjs prepare metapp-gateway-0.1.0.0024-amd64
```

看到 `staged` 后，再运行：

```sh
node /tmp/install-gateway-release.mjs install metapp-gateway-0.1.0.0024-amd64
node /tmp/install-gateway-release.mjs status
```

准备阶段原 21 版继续运行。安装由现有更新服务切换并执行健康检查，完成时状态显示 `committed`。如果原 22 的 `prepare` 还在运行，先停止旧命令。若状态持续是旧 22 的 `staging`，在绿联界面重启原 `workstation` 后再运行上述命令。

NAS 需要访问 GitHub Pages 和 npm registry。公开发布文件经过签名完整性校验，首次连接时还需要下载 npm 依赖。复验使用原 21 Docker 镜像与测试用 Matrix 服务。
