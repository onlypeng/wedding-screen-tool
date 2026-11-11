package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.dto.DbBackupVo;

import javax.sql.DataSource;
import java.io.IOException;
import java.nio.file.*;
import java.sql.Connection;
import java.sql.Statement;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * 数据库备份（容灾缺口：sqlite 单文件、此前零备份策略）。
 *
 * <p><b>为什么用 {@code VACUUM INTO} 而不是文件拷贝</b>：直接 {@code Files.copy}
 * 数据库文件，拷到的一半可能正有写入落盘（WAL/回滚日志与主库不一致）——
 * 婚礼现场后台一直在写（回执、弹幕、抽奖），拷出一份「看着完整、恢复时损坏」
 * 的备份比没有备份更坑。{@code VACUUM INTO} 是 SQLite 官方的在线备份入口，
 * 在同一个连接里拿一致性快照，目标文件要么完整、要么根本不生成。
 *
 * <p><b>数据源不是 sqlite 时明确说不支持</b>：生产 profile 是 MySQL，
 * 它的备份属于数据库侧职责（mysqldump / 主从），平台不该假装能备——
 * 返回 {@code kind=unsupported} 与一句人话，不生成任何文件。
 */
@Slf4j
@Service
public class DbBackupService {

    /** 保留最近 N 份，更老的自动清掉（只动自己这个目录，绝不碰 data 根下的库文件）。 */
    private static final int KEEP = 10;

    private static final DateTimeFormatter TS = DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss");

    @Autowired
    private DataSource dataSource;

    /**
     * 立即备份一次。
     *
     * @return 备份文件信息；数据源不是 sqlite 时 {@code kind=unsupported}（不生成文件）
     */
    public DbBackupVo backup() {
        String url = jdbcUrl();
        if (url == null || !url.startsWith("jdbc:sqlite:")) {
            log.warn("[备份] 当前数据源不是 sqlite（{}），跳过备份", url);
            return new DbBackupVo()
                    .setKind("unsupported")
                    .setFilename("")
                    .setCreatedAt(LocalDateTime.now().format(DateTimeFormatter.ISO_LOCAL_DATE_TIME));
        }
        Path dir = backupDir(url);
        if (dir == null) {
            return new DbBackupVo()
                    .setKind("failed")
                    .setFilename("")
                    .setCreatedAt(LocalDateTime.now().format(DateTimeFormatter.ISO_LOCAL_DATE_TIME));
        }
        try {
            Files.createDirectories(dir);
            String target = dir.resolve("wedding_show_" + LocalDateTime.now().format(TS) + ".db")
                    .toAbsolutePath().normalize().toString();
            // 路径进 SQL 字面量：单引号加倍（SQLite 字符串没有反斜杠转义，
            // Windows 路径里的 \ 原样传进去即可）
            String sql = "VACUUM INTO '" + target.replace("'", "''") + "'";
            try (Connection conn = dataSource.getConnection();
                 Statement st = conn.createStatement()) {
                // VACUUM 不能跑在事务里：这里没有 @Transactional，连接默认 autocommit
                st.execute(sql);
            }
            long size = Files.size(Paths.get(target));
            trimOld(dir);
            log.info("[备份] 完成：{}（{}KB）", target, size / 1024);
            return new DbBackupVo()
                    .setKind("sqlite-vacuum")
                    .setFilename(Paths.get(target).getFileName().toString())
                    .setSize(size)
                    .setCreatedAt(LocalDateTime.now().format(DateTimeFormatter.ISO_LOCAL_DATE_TIME));
        } catch (Exception e) {
            // 备份失败绝不向上炸：管理台照实展示失败原因即可
            log.error("[备份] 失败：{}", e.getMessage(), e);
            return new DbBackupVo()
                    .setKind("failed")
                    .setFilename("")
                    .setCreatedAt(LocalDateTime.now().format(DateTimeFormatter.ISO_LOCAL_DATE_TIME));
        }
    }

    /** 已有备份列表（新的在前，最多 20 条）。 */
    public List<DbBackupVo> list() {
        List<DbBackupVo> out = new ArrayList<>();
        Path dir = backupDir(jdbcUrl());
        if (dir == null || !Files.isDirectory(dir)) return out;
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(dir, "wedding_show_*.db")) {
            for (Path p : ds) {
                try {
                    out.add(new DbBackupVo()
                            .setKind("sqlite-vacuum")
                            .setFilename(p.getFileName().toString())
                            .setSize(Files.size(p))
                            .setCreatedAt(LocalDateTime.ofInstant(
                                    Files.getLastModifiedTime(p).toInstant(),
                                    java.time.ZoneId.systemDefault())
                                    .format(DateTimeFormatter.ISO_LOCAL_DATE_TIME)));
                } catch (IOException ignore) {
                    // 单个文件读不动（被占用/权限）就跳过它，不影响列表其余部分
                }
            }
        } catch (IOException e) {
            log.warn("[备份] 读取备份目录失败：{}", e.getMessage());
        }
        out.sort(Comparator.comparing(DbBackupVo::getCreatedAt).reversed());
        return out.size() > 20 ? out.subList(0, 20) : out;
    }

    /** JDBC URL（走标准 JDBC 元数据，不依赖具体连接池实现）。 */
    private String jdbcUrl() {
        try (Connection conn = dataSource.getConnection()) {
            return conn.getMetaData().getURL();
        } catch (Exception e) {
            log.warn("[备份] 取数据源 URL 失败：{}", e.getMessage());
            return null;
        }
    }

    /**
     * 备份目录 = 库文件所在目录 + {@code backup} 子目录。
     *
     * <p><b>为什么不写死相对路径</b>：{@code ./data/backup} 依赖 JVM 工作目录，
     * 换种启动方式（IDE 直接跑 main、jar 方式）就可能备到别处去。从 JDBC URL
     * 里的库文件路径推导，备份永远躺在库旁边。
     */
    private Path backupDir(String url) {
        if (url == null) return null;
        String path = url.substring("jdbc:sqlite:".length());
        int q = path.indexOf('?');
        if (q >= 0) path = path.substring(0, q);
        Path db = Paths.get(path).toAbsolutePath().normalize();
        return db.getParent() == null ? null : db.getParent().resolve("backup");
    }

    /** 只保留最近 {@link #KEEP} 份（按修改时间）。 */
    private void trimOld(Path dir) {
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(dir, "wedding_show_*.db")) {
            List<Path> all = new ArrayList<>();
            for (Path p : ds) all.add(p);
            all.sort(Comparator.comparingLong((Path p) -> p.toFile().lastModified()).reversed());
            for (int i = KEEP; i < all.size(); i++) {
                try {
                    Files.deleteIfExists(all.get(i));
                    log.info("[备份] 清理过期备份：{}", all.get(i).getFileName());
                } catch (IOException e) {
                    log.warn("[备份] 清理过期备份失败 {}：{}", all.get(i).getFileName(), e.getMessage());
                }
            }
        } catch (IOException e) {
            log.warn("[备份] 遍历备份目录失败：{}", e.getMessage());
        }
    }
}
