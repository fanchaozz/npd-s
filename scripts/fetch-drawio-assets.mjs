#!/usr/bin/env node
// 把 draw.io webapp（编辑器本体）准备到 public/drawio，供应用内嵌 iframe 使用。
// 来源优先级：DRAWIO_WEBAPP_DIR → 本机已装的 next-ai-drawio MCP 副本 → 缓存的 draw.war → 从 GitHub 下载。
// 产物不入库（见 .gitignore），构建时按需生成。
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const VERSION = "v32.0.2";
const SHA256 = "3cb8abec8e9bfc7504760c9cdc9194ecf7e8de178aa2a1d668801c32ecf1a1a7";
const DOWNLOAD_URL = `https://github.com/jgraph/drawio/releases/download/${VERSION}/draw.war`;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = path.join(ROOT, "public/drawio");
const CACHE_DIR = path.join(os.tmpdir(), "npd-s-drawio");
const CACHED_WAR = path.join(CACHE_DIR, `draw-${VERSION}.war`);

// 从 draw.war 中抽取的 webapp 子集（去掉 WEB-INF/META-INF 与服务端文件）
const FILE_PATTERNS = [
  "images/osa_drive-harddisk.png",
  "img/LICENSE",
  "img/lib/**",
  "js/plantuml/drawio-plantuml.min.js",
  "mxgraph/css/**",
  "resources/dia*.txt",
  "shapes/LICENSE",
  "stencils/LICENSE",
  "styles/**",
  "templates/**",
  "images/droptarget.png",
  "images/github-logo-white.svg",
  "images/github-logo.svg",
  "images/logo-flat-small.png",
  "images/sidebar-general.png",
  "images/spin.gif",
  "img/clipart/Gear_128x128.png",
  "index.html",
  "js/PostConfig.js",
  "js/PreConfig.js",
  "js/app.min.js",
  "js/bootstrap.js",
  "js/extensions.min.js",
  "js/main.js",
  "js/open.js",
  "js/shapes-14-6-5.min.js",
  "js/stencils.min.js",
  "math4/es5/drawio-mathjax.min.js",
  "mxgraph/images/maximize.gif",
  "open.html",
  "shortcuts.svg",
];

function log(message) {
  console.log(`[drawio] ${message}`);
}

function patternToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const source = escaped.replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*");
  return new RegExp(`^${source}$`);
}

const matchers = FILE_PATTERNS.map(patternToRegExp);

function wanted(name) {
  if (/^(WEB-INF|META-INF)\//.test(name)) return false;
  return matchers.some((re) => re.test(name));
}

function readVersion(dir) {
  try {
    return readFileSync(path.join(dir, ".version"), "utf8").trim();
  } catch {
    return null;
  }
}

function alreadyReady() {
  return existsSync(path.join(TARGET, "index.html")) && readVersion(TARGET) === VERSION;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function findInstalledCopies() {
  const candidates = [];
  const magpieCache = path.join(os.homedir(), ".config/magpie/mcp-npm");
  try {
    for (const entry of readdirSync(magpieCache)) {
      candidates.push(
        path.join(magpieCache, entry, "node_modules/@next-ai-drawio/mcp-server/dist/drawio"),
      );
    }
  } catch {
    /* 没装过 magpie 的 MCP */
  }
  if (process.env.APPDATA) {
    candidates.push(
      path.join(process.env.APPDATA, "npm/node_modules/@next-ai-drawio/mcp-server/dist/drawio"),
    );
  }
  candidates.push(path.join(ROOT, "node_modules/@next-ai-drawio/mcp-server/dist/drawio"));
  return candidates.filter((dir) => existsSync(path.join(dir, "index.html")) && readVersion(dir) === VERSION);
}

function installFromDir(source, label) {
  rmSync(TARGET, { recursive: true, force: true });
  mkdirSync(path.dirname(TARGET), { recursive: true });
  cpSync(source, TARGET, { recursive: true });
  log(`copied ${label} -> ${TARGET}`);
}

/** 读 zip 中央目录，按 FILE_PATTERNS 抽文件到 TARGET */
function extractWar(buffer) {
  // End of central directory: 从尾部找签名 0x06054b50
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("draw.war 不是有效的 zip 文件");
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  rmSync(TARGET, { recursive: true, force: true });
  mkdirSync(TARGET, { recursive: true });

  let written = 0;
  let bytes = 0;
  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("draw.war 中央目录损坏");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/") || !wanted(name)) continue;
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`条目头损坏：${name}`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`不支持的压缩方式 ${method}：${name}`);

    const target = path.join(TARGET, name);
    if (!target.startsWith(TARGET + path.sep)) throw new Error(`不安全的路径：${name}`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
    written += 1;
    bytes += data.length;
  }
  writeFileSync(path.join(TARGET, "LICENSE"), readFileSync(path.join(ROOT, "scripts/drawio-license.txt")));
  writeFileSync(path.join(TARGET, ".version"), `${VERSION}\n`);
  log(`extracted ${written} files (${(bytes / 1048576).toFixed(1)} MB) from draw.war -> ${TARGET}`);
}

function downloadWar(dest) {
  mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}`;
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || "";
  log(`downloading ${DOWNLOAD_URL}${proxy ? ` via ${proxy}` : ""} ...`);
  try {
    const args = ["-fsSL", "-o", tmp];
    if (proxy) args.push("-x", proxy);
    args.push(DOWNLOAD_URL);
    execFileSync("curl", args, { stdio: "inherit", timeout: 10 * 60 * 1000 });
  } catch (error) {
    rmSync(tmp, { force: true });
    throw new Error(`下载 draw.war 失败：${error.message}（可设置 DRAWIO_WEBAPP_DIR 指向已有的 drawio 资源目录）`);
  }
  const buffer = readFileSync(tmp);
  rmSync(tmp, { force: true });
  const actual = sha256(buffer);
  if (actual !== SHA256) throw new Error(`draw.war 校验失败：期望 ${SHA256}，实际 ${actual}`);
  writeFileSync(dest, buffer);
  return buffer;
}

function main() {
  const force = process.argv.includes("--force");
  if (!force && alreadyReady()) {
    log(`public/drawio 已就绪（${VERSION}）`);
    return;
  }

  const envDir = process.env.DRAWIO_WEBAPP_DIR;
  if (envDir && existsSync(path.join(envDir, "index.html"))) {
    installFromDir(envDir, `DRAWIO_WEBAPP_DIR (${envDir})`);
    return;
  }

  const installed = findInstalledCopies();
  if (installed.length > 0) {
    installFromDir(installed[0], "installed @next-ai-drawio/mcp-server copy");
    return;
  }

  let war = null;
  if (existsSync(CACHED_WAR)) {
    const cached = readFileSync(CACHED_WAR);
    if (sha256(cached) === SHA256) war = cached;
    else rmSync(CACHED_WAR, { force: true });
  }
  if (!war) war = downloadWar(CACHED_WAR);
  extractWar(war);
}

try {
  main();
} catch (error) {
  console.error(`[drawio] ${error.message}`);
  process.exit(1);
}
