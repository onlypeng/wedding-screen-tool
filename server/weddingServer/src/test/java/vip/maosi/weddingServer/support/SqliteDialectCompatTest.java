package vip.maosi.weddingServer.support;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import org.apache.ibatis.type.ByteArrayTypeHandler;
import org.apache.ibatis.type.BlobTypeHandler;
import org.apache.ibatis.type.JdbcType;
import org.apache.ibatis.type.TypeHandler;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import vip.maosi.weddingServer.config.MybatisPlusConfig;

import java.lang.reflect.Field;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * SQLite 方言兼容性护栏（守卫本机调试用文件库）。
 *
 * <p>这两条都不是「SQLite 的 SQL 语义」问题，而是 **sqlite-jdbc 这个 JDBC 驱动的能力缺口**，
 * 一旦被踩中，症状会伪装成业务 Bug（接口 500「服务繁忙」，日志里也只是一句
 * {@code SQLFeatureNotSupportedException}），排查成本很高。故在此钉死：
 *
 * <ol>
 *   <li><b>自增主键回填</b>：MyBatis-Plus 的 {@code @TableId(type = IdType.AUTO)} 依赖
 *       {@code Statement#getGeneratedKeys()}。sqlite-jdbc 在 <b>3.43.0.0 移除了该实现</b>、
 *       3.45.0.0 才恢复 → 3.43.x / 3.44.x 上「INSERT 已写入、接口却报失败」，
 *       所有自增主键写入（上传图片/音视频、发弹幕、参与抽奖）全挂。</li>
 *   <li><b>BLOB 读取</b>：MyBatis 对「{@code byte[]} + JdbcType.BLOB」默认用
 *       {@code BlobTypeHandler}（内部 {@code ResultSet#getBlob()}），而 sqlite-jdbc
 *       <b>始终未实现 {@code getBlob()}</b>。只要 SELECT 带出 {@code image.file_data}，
 *       整条查询即失败 → 照片墙 / 图片直链 / 图片删除在 SQLite 下整体不可用。
 *       项目侧的对策见 {@link MybatisPlusConfig#byteArrayBlobTypeHandlerCustomizer()}。</li>
 * </ol>
 *
 * <p><b>注意</b>：{@code jdbc:sqlite::memory:} 每条连接都是一个**独立的**内存库，
 * 因此建表与读写必须共用同一条连接，不能建完再新开一条。
 *
 * @author Alex（工程师）
 */
class SqliteDialectCompatTest {

    private static final String URL = "jdbc:sqlite::memory:";

    static {
        try {
            Class.forName("org.sqlite.JDBC");
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException("sqlite-jdbc 不在测试 classpath 上", e);
        }
    }

    /**
     * 造一条已建好表的连接（自增主键 + BLOB 列），并塞入一行。
     * 调用方拿到后必须在同一连接上完成后续读写。
     */
    private static Connection seededDb() throws SQLException {
        Connection c = DriverManager.getConnection(URL);
        try (Statement s = c.createStatement()) {
            s.execute("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, file_data BLOB, name TEXT)");
        }
        try (PreparedStatement ps = c.prepareStatement("INSERT INTO t (name) VALUES (?)")) {
            ps.setString(1, "seed");
            ps.executeUpdate();
        }
        return c;
    }

    private static void writeBlob(Connection c, byte[] payload) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("UPDATE t SET file_data = ? WHERE id = 1")) {
            ps.setBytes(1, payload);
            ps.executeUpdate();
        }
    }

    /** 把 {@code MybatisPlusConfig} 的 {@code @Value} 字段灌成指定方言（不启 Spring 上下文）。 */
    private static MybatisConfiguration configurationFor(String dialect) throws Exception {
        MybatisPlusConfig config = new MybatisPlusConfig();
        Field field = MybatisPlusConfig.class.getDeclaredField("dbType");
        field.setAccessible(true);
        field.set(config, dialect);
        MybatisConfiguration mybatis = new MybatisConfiguration();
        config.byteArrayBlobTypeHandlerCustomizer().customize(mybatis);
        return mybatis;
    }

    // ------------------------------------------------------------------
    //  ① 自增主键：驱动版本下限（pom 里 sqlite-jdbc 必须 ≥ 3.45.0.0）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("sqlite-jdbc 必须实现 getGeneratedKeys：否则 @TableId(AUTO) 的写入全部报「服务繁忙」")
    void generatedKeysMustBeSupported() throws Exception {
        try (Connection c = seededDb();
             PreparedStatement ps = c.prepareStatement(
                     "INSERT INTO t (name) VALUES (?)", Statement.RETURN_GENERATED_KEYS)) {
            ps.setString(1, "typed");
            assertThat(ps.executeUpdate()).isEqualTo(1);

            try (ResultSet keys = ps.getGeneratedKeys()) {
                assertThat(keys.next()).as("getGeneratedKeys 返回了空结果集").isTrue();
                assertThat(keys.getInt(1)).as("回填的自增主键").isPositive();
            }
        }
    }

    // ------------------------------------------------------------------
    //  ② BLOB：类型处理器必须被换掉，且真的能读出字节
    // ------------------------------------------------------------------

    @Test
    @DisplayName("BLOB 列可用 getBytes 读出（这是绕过 getBlob 缺口的可行路径）")
    void blobReadableViaGetBytes() throws Exception {
        byte[] payload = { 1, 2, 3, 4, 5 };
        try (Connection c = seededDb()) {
            writeBlob(c, payload);
            try (Statement s = c.createStatement();
                 ResultSet rs = s.executeQuery("SELECT file_data FROM t WHERE id = 1")) {
                assertThat(rs.next()).isTrue();
                assertThat(rs.getBytes("file_data")).containsExactly(payload);
            }
        }
    }

    @Test
    @DisplayName("SQLite 方言下 byte[]+BLOB 必须走 ByteArrayTypeHandler，并且能真读出 BLOB 字节")
    void sqliteDialectReadsBlobThroughByteArrayHandler() throws Exception {
        TypeHandler<?> handler =
                configurationFor("sqlite").getTypeHandlerRegistry().getTypeHandler(byte[].class, JdbcType.BLOB);
        assertThat(handler).isInstanceOf(ByteArrayTypeHandler.class);

        byte[] payload = { 9, 8, 7 };
        try (Connection c = seededDb()) {
            writeBlob(c, payload);
            // 关键：走 MyBatis 的处理器真实读一次（而不是直接调 rs.getBytes），确保链路成立
            try (Statement s = c.createStatement();
                 ResultSet rs = s.executeQuery("SELECT file_data FROM t WHERE id = 1")) {
                assertThat(rs.next()).isTrue();
                Object read = handler.getResult(rs, "file_data");
                assertThat(read).isInstanceOf(byte[].class);
                assertThat((byte[]) read).containsExactly(payload);
            }
        }
    }

    @Test
    @DisplayName("MySQL 方言（生产）保持 MyBatis 默认的 BlobTypeHandler —— 生产行为零变化")
    void mysqlDialectKeepsMybatisDefault() throws Exception {
        TypeHandler<?> handler =
                configurationFor("mysql").getTypeHandlerRegistry().getTypeHandler(byte[].class, JdbcType.BLOB);
        assertThat(handler).isInstanceOf(BlobTypeHandler.class);
    }

    @Test
    @DisplayName("记录上游缺口：getBlob 未实现正是这个定制存在的原因")
    void driverStillLacksGetBlob() throws Exception {
        try (Connection c = DriverManager.getConnection(URL);
             Statement s = c.createStatement();
             ResultSet rs = s.executeQuery("SELECT 1")) {
            assertThat(rs.next()).isTrue();
            assertThatThrownBy(() -> rs.getBlob(1))
                    .isInstanceOf(SQLException.class)
                    .hasMessageContaining("not implemented by SQLite JDBC driver");
        }
    }
}
