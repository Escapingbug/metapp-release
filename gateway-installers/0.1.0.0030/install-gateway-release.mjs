import { spawn } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [action, argument, lockFlag] = process.argv.slice(2);
const root = resolve(process.env.METAPP_GATEWAY_INSTALL_ROOT ?? '/data/gateway-runtime');
const releasePattern = /^metapp-gateway-0\.1\.0\.\d{4}-amd64$/;
const privatePackagePattern = /^vendor\/malink-sdk\/[a-zA-Z0-9._-]+\.tgz$/;
let prepareStage = 'verify';
const matrixCryptoPath = 'node_modules/@matrix-org/matrix-sdk-crypto-nodejs/matrix-sdk-crypto.linux-x64-gnu.node';

function run(command, args, cwd, stdio = ['ignore', 2, 2]) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, stdio });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolveRun();
      else if (command === 'flock' && code === 75) reject(new Error('已有另一条 Gateway 安装命令正在运行'));
      else reject(new Error(`${command} exited with ${code ?? signal}`));
    });
  });
}

function assetUrl(asset) {
  const url = new URL(asset.url);
  if (url.protocol !== 'https:' || url.username || url.password ||
      !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || asset.bytes > 100 * 1024 ** 2) {
    throw new Error('Invalid signed installer asset');
  }
  return url;
}

async function matches(path, asset) {
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for await (const chunk of createReadStream(path)) {
      bytes += chunk.length;
      if (bytes > asset.bytes) return false;
      hash.update(chunk);
    }
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  return bytes === asset.bytes && hash.digest('hex') === asset.sha256;
}

async function download(asset, temporary) {
  const url = assetUrl(asset);
  const cache = join(root, 'installer-cache');
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const output = join(cache, asset.sha256);
  if (await matches(output, asset)) return output;
  console.error(`下载 ${basename(url.pathname)}（${Math.ceil(asset.bytes / 1024)} KiB）`);
  const partial = join(temporary, asset.sha256 + '.download');
  for (const backoff of [1000, 3000, 0]) {
    try {
      await downloadAsset(url, asset, partial);
      await rename(partial, output);
      return output;
    } catch (error) {
      await rm(partial, { force: true });
      const retryable = error.retryable || error.name === 'TimeoutError' || error instanceof TypeError ||
        ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(error.code);
      if (!backoff || !retryable) throw error;
      console.error(`下载暂时中断，正在重试：${basename(url.pathname)}`);
      await delay(backoff);
    }
  }
}

async function downloadAsset(url, asset, partial) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Object.assign(new Error(`Installer download failed (HTTP ${response.status})`),
      { retryable: response.status === 408 || response.status === 429 || response.status >= 500 });
  }
  if (new URL(response.url).protocol !== 'https:') {
    await response.body.cancel();
    throw new Error('Installer download redirected outside HTTPS');
  }
  let received = 0;
  const limit = new Transform({ transform(chunk, _, callback) {
    received += chunk.length;
    if (received > asset.bytes) callback(new Error('Installer asset exceeds its signed length'));
    else callback(null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
  if (!await matches(partial, asset)) throw new Error(`Installer asset hash mismatch: ${basename(url.pathname)}`);
}

async function prepare(updates, releaseId, program) {
  const staged = await updates.stage(releaseId);
  if (staged.phase === 'staged' || staged.phase === 'committed') return staged;
  if (staged.phase !== 'agent_required' || staged.releaseId !== releaseId) {
    throw new Error(`Gateway could not prepare ${releaseId}: ${staged.detail ?? staged.phase}`);
  }
  const workspace = join(root, 'agent-updates', releaseId);
  const { update, signer, signature } = JSON.parse(await readFile(join(workspace, 'update-prompt.json'), 'utf8'));
  const config = JSON.parse(await readFile(process.env.METAPP_GATEWAY_UPDATE_CONFIG ?? '/opt/metapp/update-config.json', 'utf8'));
  const protocol = pathToFileURL(join(program, 'node_modules/@malink/protocol/dist/index.js')).href;
  const { canonicalJsonBytes } = await import(protocol);
  if (update.releaseId !== releaseId || update.buildId !== releaseId || signer.keyId !== config.signer.keyId ||
      signature.keyId !== config.signer.keyId || signature.algorithm !== 'ES256' ||
      !verify('sha256', canonicalJsonBytes(update),
        { key: createPublicKey({ key: config.signer.publicKey, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature.value, 'base64url'))) {
    throw new Error('Installer manifest signature is invalid');
  }
  const installer = update.compatibility?.metappInstaller;
  if (![1, 2].includes(installer?.version) || !Array.isArray(installer.dependencies) || installer.dependencies.length > 20) {
    throw new Error('This release does not provide a compatible Metapp installer');
  }
  assetUrl(installer.matrixCrypto);
  if (installer.version === 2) assetUrl(installer.hasRuntime);
  const paths = new Set();
  for (const asset of installer.dependencies) {
    if (!privatePackagePattern.test(asset.path) || paths.has(asset.path)) throw new Error('Invalid installer dependency path');
    assetUrl(asset);
    paths.add(asset.path);
  }
  const temporary = await mkdtemp(join(workspace, '.metapp-install-'));
  try {
    const source = join(temporary, 'source');
    const output = join(temporary, 'output');
    await mkdir(source);
    prepareStage = 'download';
    const archive = await download(installer, temporary);
    prepareStage = 'assemble';
    await run('tar', ['--no-same-owner', '-xzf', archive, '-C', source], workspace);
    prepareStage = 'download';
    for (const asset of installer.dependencies) {
      const path = join(source, asset.path);
      await mkdir(dirname(path), { recursive: true });
      const cached = await download(asset, temporary);
      await pipeline(createReadStream(cached), createWriteStream(path, { flags: 'wx' }));
    }
    prepareStage = 'dependencies';
    console.error('按发布锁文件安装 Gateway 生产依赖…');
    await run('pnpm', ['install', '--prod', '--frozen-lockfile', '--store-dir', join(root, 'pnpm-store')], source);
    prepareStage = 'assemble';
    console.error('组装并校验 Gateway 候选版本…');
    await run(process.execPath, [
      '--import', join(source, 'apps/office-gateway/node_modules/tsx/dist/loader.mjs'),
      join(source, 'apps/office-gateway/scripts/build-release.ts'), output, '--reuse-host-node',
    ], source);
    prepareStage = 'download';
    const existingCrypto = join(program, matrixCryptoPath);
    const matrixCrypto = await matches(existingCrypto, installer.matrixCrypto)
      ? existingCrypto
      : await download(installer.matrixCrypto, temporary);
    const installedCrypto = join(output, 'program', matrixCryptoPath);
    await copyFile(matrixCrypto, installedCrypto);
    if (!await matches(installedCrypto, installer.matrixCrypto)) throw new Error('Matrix crypto binary failed verification');
    if (installer.version === 2) {
      const hasRuntime = join(output, 'program', 'runtime', 'has');
      await mkdir(hasRuntime);
      const archive = await download(installer.hasRuntime, temporary);
      prepareStage = 'assemble';
      await run('tar', ['--no-same-owner', '-xzf', archive, '-C', hasRuntime], workspace);
      await run(join(hasRuntime, 'llama-server'), ['--version'], workspace);
    }
    prepareStage = 'validate';
    const state = await updates.status();
    if (state.releaseId !== releaseId || state.phase !== 'agent_required') {
      if (state.releaseId === releaseId && state.phase === 'staged') return state;
      throw new Error('Gateway update state changed while preparing the installer');
    }
    const candidate = join(workspace, 'candidate');
    const previous = join(temporary, 'previous');
    const previousExists = await rename(candidate, previous).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    try {
      await rename(join(output, 'program'), candidate);
    } catch (error) {
      if (previousExists) await rename(previous, candidate);
      throw error;
    }
    return await updates.submitAgentRelease(releaseId);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function main() {
  if (!['status', 'prepare', 'install'].includes(action) || (argument && !releasePattern.test(argument))) {
    throw new Error('Usage: node install-gateway-release.mjs status | prepare [release] | install [release]');
  }
  const program = await realpath(join(root, 'current'));
  if (!program.startsWith(join(root, 'releases') + sep)) throw new Error('Invalid installed Gateway path');
  const { GatewayUpdateSupervisorClient } = await import(pathToFileURL(join(program, 'node_modules/@malink/sdk/dist/gateway.js')).href);
  const updates = new GatewayUpdateSupervisorClient(join(root, 'update.sock'), 600_000);
  if (action === 'status') return updates.status();
  const releaseId = argument ?? (await updates.availableRelease())?.releaseId;
  if (!releaseId || !releasePattern.test(releaseId)) throw new Error('No compatible Gateway update is available');
  if (action === 'install') return updates.scheduleApply(releaseId, false);
  const state = await prepare(updates, releaseId, program);
  if (!['staged', 'committed'].includes(state.phase)) throw new Error(state.detail ?? state.phase);
  return state;
}

try {
  if (['prepare', 'install'].includes(action) && !lockFlag) {
    // util-linux holds and releases this lock even when the installer is interrupted.
    await run('flock', ['--nonblock', '--conflict-exit-code', '75', join(root, 'metapp-installer.lock'),
      process.execPath, process.argv[1], action, argument ?? '', '--locked'], undefined, 'inherit');
  } else {
    console.log(JSON.stringify(await main(), null, 2));
  }
} catch (error) {
  console.error(error.message);
  if (action === 'prepare' && lockFlag) {
    const cause = error.code ?? error.cause?.code;
    const kind = cause === 'ENOSPC' ? 'space' : cause === 'EACCES' || cause === 'EROFS' ? 'permissions' : prepareStage;
    console.error(`METAPP_PREPARE_FAILURE=${kind}`);
  }
  process.exitCode = 1;
}
