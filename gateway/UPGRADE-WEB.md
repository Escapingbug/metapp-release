# Metapp NAS Gateway 22 修正版 · 网页更新

从此版开始，可在 Metapp 网页的 **设置 → 设备 → NAS → Gateway software** 下准备和确认安装后续稳定版本。NAS 验签并安装依赖，Gateway 会等正在运行的工作结束再切换。更新无需 Agent 或模型账号。

## 0026 及更早版本的一次性升级

在原 `workstation` 容器终端执行。已经安装 0025 或 0026 的用户可以使用当前容器中的安装器：

```sh
installer=/data/gateway-runtime/current/app/scripts/install-gateway-release.mjs
node "$installer" prepare metapp-gateway-0.1.0.0027-amd64
```

如果当前安装器不存在或提示不兼容，请下载新版脚本并准备：

```sh
installer=/tmp/install-gateway-0027.mjs
node -e 'fetch("https://escapingbug.github.io/metapp-release/gateway-installers/0.1.0.0027/install-gateway-release.mjs").then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);const b=Buffer.from(await r.arrayBuffer());if(require("node:crypto").createHash("sha256").update(b).digest("hex")!=="5c5e46fa4b481209509f5f995d177943f5edc3982a24eaa6b92ca38e490cffba")throw Error("SHA-256 mismatch");require("node:fs").writeFileSync("/tmp/install-gateway-0027.mjs",b)})' &&
node "$installer" prepare metapp-gateway-0.1.0.0027-amd64
```

看到 `staged` 后执行：

```sh
node "$installer" install metapp-gateway-0.1.0.0027-amd64
node "$installer" status
```

等待状态变为 `committed`，在 Metapp 的 **App & help** 应用网页更新。此次继续使用原容器、Matrix 和 Office 数据。后续有更新时可在网页操作。
