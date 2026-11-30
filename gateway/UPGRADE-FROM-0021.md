# Metapp NAS Gateway 22 修正版 · HaS 修复

修复 `Local HaS connection failed`。原 21 版安装包里有 HaS 模型，但缺少本地推理运行器。此补丁安装独立的 llama.cpp b10054 CPU 运行器，复用容器内原模型。支持从 21 版或 22 修正版 `0024` 原地升级，继续使用现有 Docker 项目、Matrix 配对和 Office 资料。

## 在原 workstation 容器终端运行

下载并校验新版安装脚本，再准备更新：

```sh
node -e 'fetch("https://escapingbug.github.io/metapp-release/gateway-installers/0.1.0.0025/install-gateway-release.mjs").then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);const b=Buffer.from(await r.arrayBuffer());if(require("node:crypto").createHash("sha256").update(b).digest("hex")!=="5c5e46fa4b481209509f5f995d177943f5edc3982a24eaa6b92ca38e490cffba")throw Error("SHA-256 mismatch");require("node:fs").writeFileSync("/tmp/install-gateway-release.mjs",b)})' &&
node /tmp/install-gateway-release.mjs prepare metapp-gateway-0.1.0.0025-amd64
```

看到 `staged` 后执行：

```sh
node /tmp/install-gateway-release.mjs install metapp-gateway-0.1.0.0025-amd64
node /tmp/install-gateway-release.mjs status
```

等状态为 `committed` 后，检查本地推理服务是否已就绪：

```sh
node -e 'fetch("http://127.0.0.1:18080/health").then(async r=>{console.log(r.status,await r.text());if(!r.ok)process.exitCode=1})'
```

返回 `200 {"status":"ok"}` 后回 Metapp 重试刚才操作。安装后模型加载需要一点时间。整个升级在原容器中执行，HaS 仅在容器本机提供服务，无需模型账号。
