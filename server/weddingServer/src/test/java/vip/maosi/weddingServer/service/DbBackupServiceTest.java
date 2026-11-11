package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mockito;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.dto.DbBackupVo;

import javax.sql.DataSource;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 数据库备份（{@link DbBackupService}）的契约：VACUUM INTO 真的产出
 * 一份**含数据**的备份文件；数据源不是 sqlite 时明确说不支持、不生成文件；
 * 列表按新到旧、有上限；超量自动清理。
 *
 * <p><b>为什么值得单测</b>：备份这件事的失败全是「静默」的——路径推导错会备到
 * 别处、VACUUM 语法错会抛 but 被 catch 成 failed、拷半份会恢复时才发现。
 * 用真文件库跑真 SQL，是唯一能抓住这些的姿势。
 *
 * <p>Windows 上 sqlite 连接不关会锁住文件，JUnit 连临时目录都删不掉
 * （测试直接 ERROR 在清理阶段）—— 每个用真库的用例都必须 {@code destroy()}。
 */
class DbBackupServiceTest {

    /** 建一个带数据的真 sqlite 文件库 */
    private static void seedDb(String url) throws Exception {
        try (Connection c = DriverManager.getConnection(url);
             Statement st = c.createStatement()) {
            st.execute("create table if not exists probe (id integer primary key, v text)");
            st.execute("insert into probe (v) values ('backup-me')");
        }
    }

    /** 备份文件里能不能查到原库的数据（备份有效性的唯一硬标准） */
    private static boolean backupHasData(Path backup) {
        try (Connection c = DriverManager.getConnection("jdbc:sqlite:" + backup.toAbsolutePath());
             Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("select v from probe")) {
            return rs.next() && "backup-me".equals(rs.getString(1));
        } catch (Exception e) {
            return false;
        }
    }

    @Test
    @DisplayName("备份：产出含数据的文件，kind=sqlite-vacuum，目录在库旁边")
    void backup_shouldProduceRestorableFile(@TempDir Path tmp) throws Exception {
        Path db = tmp.resolve("wedding_show.db");
        String url = "jdbc:sqlite:" + db.toAbsolutePath();
        seedDb(url);
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                DriverManager.getConnection(url), true);
        DbBackupService service = new DbBackupService();
        ReflectionTestUtils.setField(service, "dataSource", ds);
        DbBackupVo vo;
        try {
            vo = service.backup();
        } finally {
            ds.destroy();
        }

        assertEquals("sqlite-vacuum", vo.getKind(), "成功备份的类型标记");
        assertNotNull(vo.getSize());
        assertTrue(vo.getSize() > 0, "备份应有字节");
        Path backupDir = tmp.resolve("backup");
        assertTrue(Files.isDirectory(backupDir), "备份目录应建在库文件旁边");
        Path backup = backupDir.resolve(vo.getFilename());
        assertTrue(Files.exists(backup), "备份文件应存在：" + vo.getFilename());
        assertTrue(backupHasData(backup), "备份必须含原库数据（否则恢复时才发现就晚了）");
    }

    @Test
    @DisplayName("列表：备份后能列出来，字段齐全")
    void list_shouldReturnBackups(@TempDir Path tmp) throws Exception {
        Path db = tmp.resolve("wedding_show.db");
        String url = "jdbc:sqlite:" + db.toAbsolutePath();
        seedDb(url);
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                DriverManager.getConnection(url), true);
        DbBackupService service = new DbBackupService();
        ReflectionTestUtils.setField(service, "dataSource", ds);
        List<DbBackupVo> list;
        try {
            service.backup();
            list = service.list();
        } finally {
            ds.destroy();
        }

        assertEquals(1, list.size());
        DbBackupVo vo = list.get(0);
        assertNotNull(vo.getFilename());
        assertTrue(vo.getFilename().startsWith("wedding_show_"), "文件名带库名前缀");
        assertTrue(vo.getFilename().endsWith(".db"));
        assertTrue(vo.getSize() > 0);
        assertNotNull(vo.getCreatedAt());
    }

    @Test
    @DisplayName("非 sqlite 数据源（MySQL）：明确 unsupported，不生成任何文件")
    void backup_mysql_shouldSayUnsupported(@TempDir Path tmp) throws Exception {
        // 元数据是标准 JDBC 接口，mock 即可报告一个 mysql URL
        Connection conn = Mockito.mock(Connection.class);
        DatabaseMetaData meta = Mockito.mock(DatabaseMetaData.class);
        Mockito.when(conn.getMetaData()).thenReturn(meta);
        Mockito.when(meta.getURL()).thenReturn("jdbc:mysql://127.0.0.1:3306/wedding_show");
        DataSource ds = Mockito.mock(DataSource.class);
        Mockito.when(ds.getConnection()).thenReturn(conn);

        DbBackupService service = new DbBackupService();
        ReflectionTestUtils.setField(service, "dataSource", ds);

        DbBackupVo vo = service.backup();

        assertEquals("unsupported", vo.getKind());
        assertTrue(Files.notExists(tmp.resolve("backup")), "不支持时不该建备份目录");
    }

    @Test
    @DisplayName("保留策略：超过 KEEP 份后自动清老的，只留最近的")
    void backup_shouldTrimOldBeyondKeep(@TempDir Path tmp) throws Exception {
        Path db = tmp.resolve("wedding_show.db");
        String url = "jdbc:sqlite:" + db.toAbsolutePath();
        seedDb(url);
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                DriverManager.getConnection(url), true);
        DbBackupService service = new DbBackupService();
        ReflectionTestUtils.setField(service, "dataSource", ds);
        try {
            // 时间戳精确到秒，连备多份会同名互相覆盖 —— 手动塞 12 个假文件更直接
            Path dir = tmp.resolve("backup");
            Files.createDirectories(dir);
            for (int i = 0; i < 12; i++) {
                Files.write(dir.resolve(String.format("wedding_show_202601010000%02d.db", i)),
                        new byte[]{(byte) i});
            }
            service.backup();   // 触发 trimOld：12 假 + 1 真 = 13 → 只留 KEEP=10

            try (var stream = Files.newDirectoryStream(dir, "wedding_show_*.db")) {
                long n = 0;
                for (var ignored : stream) n++;
                assertEquals(10, n, "13 份 trim 后应只剩 KEEP=10，实际 " + n);
            }
        } finally {
            ds.destroy();
        }
    }
}
