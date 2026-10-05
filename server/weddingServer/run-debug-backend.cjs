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
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const JAVA = process.env.JAVA_BIN
  || 'C:/Users/yuanlupeng/.workbuddy/binaries/jdk/jdk-17.0.20.1+1/bin/java.exe';
const CWD = process.cwd();

const cp = [
  path.join(CWD, 'target', 'classes'),
  path.join(CWD, 'target', 'test-classes'),
  fs.readFileSync(path.join(CWD, 'target', 'cp.txt'), 'utf8').trim(),
].join(';');

const env = { ...process.env };
delete env.SERVER__PORT;
delete env.SERVER__HOST;
delete env.SPRING_APPLICATION_JSON;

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
  ],
  { cwd: CWD, env, stdio: ['ignore', 'inherit', 'inherit'] },
);

child.on('exit', (code, signal) => {
  console.log(`[backend] 退出 code=${code} signal=${signal}`);
});
console.log(`[backend] 已启动 pid=${child.pid}`);
