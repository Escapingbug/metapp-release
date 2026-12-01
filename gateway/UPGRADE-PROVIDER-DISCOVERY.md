# Metapp NAS Gateway 22 修正版 · 自动发现 Agent

Gateway 会发布已安装并配置的 DeepSeek、Kimi 和 Codex。安装 DeepSeek Harness 后，将 API Key 保存到 `/data/workstation/agent-login/deepseek/api-key.txt`，即可等待新会话中的 Agent 列表同步，无需编辑 Compose。更新后的网页会默认选中唯一可用的 Agent。已有会话继续使用原来绑定的 Agent。

已安装 21、0024 或 0025 的 Linux amd64 NAS 可以从原 `workstation` 容器终端更新。

```sh
node -e 'fetch("https://escapingbug.github.io/metapp-release/gateway-installers/0.1.0.0026/install-gateway-release.mjs").then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);const b=Buffer.from(await r.arrayBuffer());if(require("node:crypto").createHash("sha256").update(b).digest("hex")!=="5c5e46fa4b481209509f5f995d177943f5edc3982a24eaa6b92ca38e490cffba")throw Error("SHA-256 mismatch");require("node:fs").writeFileSync("/tmp/install-gateway-0026.mjs",b)})' &&
node /tmp/install-gateway-0026.mjs prepare metapp-gateway-0.1.0.0026-amd64
```

看到 `staged` 后执行：

```sh
node /tmp/install-gateway-0026.mjs install metapp-gateway-0.1.0.0026-amd64
node /tmp/install-gateway-0026.mjs status
```

状态显示 `committed` 后，在 Metapp 的 App & help 检查并应用网页更新，然后新建会话。安装和授权已经完成的 DeepSeek 会出现在 Agent 列表中。HaS 运行器随此次升级继续可用。
