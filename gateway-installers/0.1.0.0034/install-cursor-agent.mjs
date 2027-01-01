import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { access, link, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const version = '2026.12.29-c9d2c23';
const source = 'https://downloads.cursor.com/lab/' + version + '/linux/x64/agent-cli-package.tar.gz';
const setprivSource = 'https://github.com/Escapingbug/metapp-release/releases/download/metapp-nas-gateway-v0.1.0.0034/setpriv-linux-amd64';
const setprivSha256 = '5a4edbec5d09fd6670d85a1cae8dc4134f3bd041f0c87315ee7b564687b47b84';
const legacyHash = 'e595374771040d03d643c2f03855d778a04ed6d5acc2a9fed70c574962466a4d';
const home = process.env.METAPP_HOME || '/data/workstation';
const action = process.argv[2] ?? 'install';

if (action === 'login') {
  const cwd = join(process.env.METAPP_GATEWAY_INSTALL_ROOT || '/data/gateway-runtime', 'current');
  execFileSync(process.execPath, ['--import', 'tsx', 'app/apps/office-gateway/src/cursor-login.ts'], {
    cwd, env: { ...process.env, METAPP_HOME: home }, stdio: 'inherit',
  });
  process.exit(0);
}
if (action === 'api-key') {
  if (!process.stdin.isTTY) throw new Error('请在 workstation 的交互终端配置 Cursor API Key');
  const readKey = `terminal_state=$(stty -g) || exit 1
    trap 'stty "$terminal_state"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    stty -echo || exit 1
    printf 'Cursor API Key: ' >&2
    IFS= read -r key && printf '%s' "$key"`;
  const key = execFileSync('bash', ['-c', readKey], {
    encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'],
  }).trim();
  console.log();
  if (!key || /\s/u.test(key)) throw new Error('Cursor API Key 为空或包含空白字符');
  const directory = join(home, 'agent-login', 'cursor');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(directory, '.key-'));
  try {
    const file = join(temporary, 'api-key.txt');
    await writeFile(file, key, { mode: 0o600, flag: 'wx' });
    await rename(file, join(directory, 'api-key.txt'));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  console.log('Cursor API Key 已保存。请在 Metapp 新建会话时选择 Cursor。');
  process.exit(0);
}
if (!['install', 'repair'].includes(action)) throw new Error('用法：node install-cursor-agent.mjs [install|repair|login|api-key]');

const runtime = join(home, 'agent-runtime');
const cursor = join(runtime, 'cursor');
const versions = join(cursor, '.local/share/cursor-agent/versions');
const bin = join(cursor, '.local/bin');
const versionDirectory = join(versions, version);
const executable = join(versionDirectory, 'cursor-agent');

if (process.platform !== 'linux' || process.arch !== 'x64') {
  throw new Error('此安装包适用于 Linux amd64 的 Metapp workstation 容器');
}

await mkdir(runtime, { recursive: true, mode: 0o700 });

async function download(url, timeoutMs, redirect = 'error') {
  const response = await fetch(url, { redirect, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok || !response.body) throw new Error('下载失败，HTTP ' + response.status);
  if (new URL(response.url).protocol !== 'https:') throw new Error('下载地址必须使用 HTTPS');
  return response;
}

// Only replace our own known build lacking LANDLOCK_ACCESS_FS_TRUNCATE.
// A repair never touches the CLI, login credentials or Gateway configuration.
async function ensureSetpriv() {
  const dest = join(runtime, 'setpriv');
  const previous = await lstat(dest).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const hash = data => createHash('sha256').update(data).digest('hex');
  function verifyAccess(file) {
    const help = execFileSync(file, ['--help'], { encoding: 'utf8', timeout: 5000, env: { LC_ALL: 'C' } });
    if (!help.includes('--landlock-access') || !/\btruncate\b/u.test(help) || !/\brefer\b/u.test(help))
      throw new Error('setpriv 缺少 Landlock 的 truncate 或 refer 权限，已保留原文件');
  }
  if (previous && (!previous.isFile() || hash(await readFile(dest)) !== legacyHash)) {
    verifyAccess(dest);
    return;
  }
  const tool = Buffer.from(await (await download(setprivSource, 45000, 'follow')).arrayBuffer());
  if (hash(tool) !== setprivSha256) throw new Error('setpriv 文件校验失败');
  const folder = await mkdtemp(join(runtime, '.setpriv-'));
  try {
    const file = join(folder, 'setpriv');
    await writeFile(file, tool, { mode: 0o755, flag: 'wx' });
    verifyAccess(file);
    if (previous) {
      const current = await lstat(dest);
      if (previous.ino !== current.ino || previous.dev !== current.dev || hash(await readFile(dest)) !== legacyHash)
        throw new Error('setpriv 已变化，请重新执行');
      await rename(file, dest);
    } else await link(file, dest);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
await ensureSetpriv();
console.log('setpriv 已支持 Landlock truncate 和 refer。');
if (action === 'repair') process.exit(0);

await mkdir(versions, { recursive: true, mode: 0o700 });
await mkdir(bin, { recursive: true, mode: 0o700 });
const alreadyInstalled = await access(executable, constants.X_OK).then(() => true, () => false);
const staging = await mkdtemp(join(versions, '.metapp-install-'));
try {
  if (!alreadyInstalled) {
    console.log('从 Cursor 官方下载并校验 ' + version + '…');
    const checksum = await (await download(source + '.sha256', 20_000)).text();
    const digest = /^([a-f0-9]{64})(?:[ \t]+\*?agent-cli-package\.tar\.gz)?\s*$/iu.exec(checksum.trim())?.[1];
    if (!digest) throw new Error('Cursor 官方校验文件格式无效');
    const archive = join(staging, 'cursor.tar.gz');
    const response = await download(source, 600_000);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive, { flags: 'wx', mode: 0o600 }));
    const sha256 = createHash('sha256');
    for await (const chunk of createReadStream(archive)) sha256.update(chunk);
    if (sha256.digest('hex') !== digest.toLowerCase()) throw new Error('Cursor 下载文件校验失败');
    const extracted = join(staging, 'program');
    await mkdir(extracted);
    execFileSync('tar', ['--no-same-owner', '--strip-components=1', '-xzf', archive, '-C', extracted]);
    await access(join(extracted, 'cursor-agent'), constants.X_OK);
    await rename(extracted, versionDirectory);
  }

  const alias = join(bin, 'agent');
  const existing = await lstat(alias).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing && !existing.isSymbolicLink()) throw new Error('现有 Cursor agent 入口不是符号链接');
  const nextAlias = join(staging, 'agent');
  await symlink('../share/cursor-agent/versions/' + version + '/cursor-agent', nextAlias);
  await rename(nextAlias, alias);

  execFileSync(alias, ['--version'], {
    env: { ...process.env, HOME: cursor }, stdio: 'inherit', timeout: 15_000,
  });
  console.log('Cursor CLI 和 Landlock 工具已安装。请运行此脚本的 login 命令登录 Cursor 账号。');
} finally {
  await rm(staging, { recursive: true, force: true });
}
