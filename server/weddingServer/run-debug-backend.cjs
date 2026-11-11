/**
 * 起本机调试后端（8899，profiles=test,sqlite）。
 *
 * 为什么不用 `mvn spring-boot:run`：`-Dspring-boot.run.useTestClasspath=true` 在这个
 * 插件版本下没把 `src/test/resources` 放进去，结果 `application-sqlite.yaml` 加载不到，
 * 数据源退化成 H2 内存库（表不存在、启动即失败）。这里显式把
 * `target/classes` + `target/test-classes` + `target/cp.txt` 拼成 classpath 直接起 JVM。
 *
 * 另外必须剔除宿主 IDE 注入的 `SERVER__PORT` / `SERVER__HOST`：
 * Spring 的宽松绑定会把 `SERVER__PORT` 解析成 `server.port`，把端口顶掉。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 微信凭证注入（本地调试实测必需）
 *
 * `application-test.yaml` 里的 appid/secret 是**占位值**（`test-mini-appid`），
 * 拿它去调微信只会拿到 `errcode 40013 invalid appid`；
 * 小程序侧的表现是 **「静默登录失败，请重试」**，然后所有需要 Token 的接口连锁 401，
 * 从现象完全看不出是配置问题 ⇒ 这里把真值注入进来。
 *
 * 真值不进仓库，按下面任一方式提供（**命令行参数优先级最高，会覆盖 yaml**）：
 *   ① 环境变量：`WX_MINI_APPID` / `WX_MINI_APPSECRET`
 *               （可选 `WX_PUBLIC_APPID` / `WX_PUBLIC_APPSECRET`，给公众号分享用）
 *   ② 本地文件：`server/weddingServer/.local-secrets.json`（已在 .gitignore 里）
 *        {
 *          "miniAppId":     "wx................",
 *          "miniAppSecret": "................................",
 *          "publicAppId":   "wx................",
 *          "publicAppSecret": "................................"
 *        }
 *
 * 两者都没有 ⇒ 按占位值启动，并明确打印「小程序登录不可用」而不是静默失败。
 * ─────────────────────────────────────────────────────────────────────────────
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/**
 * JDK 可执行文件：优先 `JAVA_BIN`，其次 `JAVA_HOME/bin/java`，
 * 再尝试 Windows 常见安装目录，最后才用 PATH 上的 `java`。
 *
 * ★ 以前这里写死了一个绝对路径（某个人的 portable JDK），换台机器 / 换个人就直接起不来。
 */
function resolveJava() {
  const win = process.platform === 'win32';
  const exe = win ? 'java.exe' : 'java';
  if (process.env.JAVA_BIN) return process.env.JAVA_BIN;
  if (process.env.JAVA_HOME) return path.join(process.env.JAVA_HOME, 'bin', exe);
  if (win) {
    const roots = [
      'C:/Program Files/Java',
      'C:/Program Files/Eclipse Adoptium',
      'C:/Program Files/Microsoft',
      'C:/Program Files/Zulu',
    ];
    for (const root of roots) {
      try {
        for (const dir of fs.readdirSync(root)) {
          const candidate = path.join(root, dir, 'bin', exe);
          if (fs.existsSync(candidate)) return candidate;
        }
      } catch {
        // 目录不存在：继续找下一个
      }
    }
  }
  return 'java';
}

const JAVA = resolveJava();
const CWD = process.cwd();

/*
 * 起飞前自检：缺 classes / cp.txt 时给出**可直接照抄**的两条 maven 命令，
 * 而不是抛一个 `ENOENT: target/cp.txt` 让人猜。
 * 注意是 `test-compile` 而不是 `compile`：`application-sqlite.yaml` / `schema-sqlite.sql`
 * 放在 src/test/resources，少了 test-classes 这套 profile 根本加载不到。
 */
const CLASSES = path.join(CWD, 'target', 'classes');
const TEST_CLASSES = path.join(CWD, 'target', 'test-classes');
const CP_FILE = path.join(CWD, 'target', 'cp.txt');
if (!fs.existsSync(CLASSES) || !fs.existsSync(TEST_CLASSES) || !fs.existsSync(CP_FILE)) {
  console.error(
    '[backend] 缺少编译产物或依赖清单，先在当前目录执行：\n'
    + '  mvn -DskipTests test-compile\n'
    + '  mvn -DskipTests dependency:build-classpath -Dmdep.outputFile=target/cp.txt\n'
    + '再运行 node run-debug-backend.cjs',
  );
  process.exit(1);
}

const cp = [
  CLASSES,
  TEST_CLASSES,
  fs.readFileSync(CP_FILE, 'utf8').trim(),
].join(process.platform === 'win32' ? ';' : ':');

const env = { ...process.env };
delete env.SERVER__PORT;
delete env.SERVER__HOST;
delete env.SPRING_APPLICATION_JSON;

/** 本地密钥文件（已 gitignore）；不存在 / 解析失败都只当「没配」，不阻断启动 */
const SECRET_FILE = path.join(CWD, '.local-secrets.json');

/** 取一个凭证：环境变量优先，其次本地文件 */
function pick(envName, localKey) {
  const fromEnv = (process.env[envName] || '').trim();
  if (fromEnv) return { value: fromEnv, from: 'env' };
  try {
    if (!fs.existsSync(SECRET_FILE)) return { value: '', from: null };
    const local = JSON.parse(fs.readFileSync(SECRET_FILE, 'utf8'));
    const v = String(local[localKey] || '').trim();
    return { value: v, from: v ? 'file' : null };
  } catch (e) {
    console.warn(`[backend] 读取 ${SECRET_FILE} 失败，按未配置处理：${e.message}`);
    return { value: '', from: null };
  }
}

const miniId = pick('WX_MINI_APPID', 'miniAppId');
const miniSecret = pick('WX_MINI_APPSECRET', 'miniAppSecret');
const pubId = pick('WX_PUBLIC_APPID', 'publicAppId');
const pubSecret = pick('WX_PUBLIC_APPSECRET', 'publicAppSecret');

/** Spring 命令行参数（最高优先级）—— 不回显 secret 本身 */
const overrides = [];
if (miniId.value && miniSecret.value) {
  overrides.push(`--token.wechat.mini-program.app-id=${miniId.value}`);
  overrides.push(`--token.wechat.mini-program.app-secret=${miniSecret.value}`);
  console.log(`[backend] 已注入微信小程序凭证（来源：${miniId.from === 'env' ? '环境变量' : '.local-secrets.json'}）`);
} else {
  console.warn('[backend] ⚠ 未配置微信小程序凭证 —— 小程序「静默登录」会失败，');
  console.warn('[backend]   前端表现为「静默登录失败，请重试」+ 后续接口连锁 401。');
  console.warn(`[backend]   配法：设环境变量 WX_MINI_APPID / WX_MINI_APPSECRET，或写 ${SECRET_FILE}`);
}
if (pubId.value && pubSecret.value) {
  overrides.push(`--token.wechat.public-program.app-id=${pubId.value}`);
  overrides.push(`--token.wechat.public-program.app-secret=${pubSecret.value}`);
  console.log(`[backend] 已注入微信公众号凭证 ${pubId.value}（来源：${pubId.from === 'env' ? '环境变量' : '.local-secrets.json'}）`);
  console.log('[backend]   提醒：公众号后台「开发 → 基本配置 → IP白名单」必须含本机公网出口 IP，');
  console.log('[backend]   否则日志报 errcode=40164 invalid ip；分享签名会退化成裸链接。');
} else {
  console.warn('[backend] ⚠ 未配置微信公众号凭证 —— 邀请函分享签名（/wxconfig/getH5Config）不可用。');
}

const child = spawn(
  JAVA,
  [
    '-Dfile.encoding=UTF-8',
    '-Duser.language=zh',
    '-cp',
    cp,
    'vip.maosi.weddingServer.WeddingServerApplication',
    '--server.port=8899',
    '--spring.profiles.active=test,sqlite',
    ...overrides,
  ],
  { cwd: CWD, env, stdio: ['ignore', 'inherit', 'inherit'] },
);

child.on('error', (err) => {
  if (err && err.code === 'ENOENT') {
    console.error(
      `[backend] 找不到 java（当前解析为 "${JAVA}"）。\n`
      + '  请安装 JDK 17，并设置环境变量之一：\n'
      + '    · JAVA_HOME=C:\\path\\to\\jdk-17   （推荐，脚本会拼 bin/java）\n'
      + '    · JAVA_BIN=C:\\path\\to\\java.exe （直接指定可执行文件）',
    );
    process.exit(1);
  }
  console.error('[backend] 启动失败：', err);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  console.log(`[backend] 退出 code=${code} signal=${signal}`);
});
console.log(`[backend] 已启动 pid=${child.pid}`);
