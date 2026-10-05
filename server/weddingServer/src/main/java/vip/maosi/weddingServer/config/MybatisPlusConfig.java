package vip.maosi.weddingServer.config;

import com.baomidou.mybatisplus.annotation.DbType;
import com.baomidou.mybatisplus.autoconfigure.ConfigurationCustomizer;
import com.baomidou.mybatisplus.extension.plugins.MybatisPlusInterceptor;
import com.baomidou.mybatisplus.extension.plugins.inner.PaginationInnerInterceptor;
import org.apache.ibatis.type.ByteArrayTypeHandler;
import org.apache.ibatis.type.JdbcType;
import org.apache.ibatis.type.TypeHandlerRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import java.util.Locale;

@EnableTransactionManagement
@Configuration
public class MybatisPlusConfig {

    /**
     * 分页方言名，取 {@link DbType} 的枚举名（大小写不敏感）。
     *
     * <p>默认 {@code mysql}——**生产与既有测试行为完全不变**。
     * 本机用 SQLite 文件库调试时，由 {@code application-sqlite.yaml} 覆盖为 {@code sqlite}。
     *
     * <p>为什么不让它继续硬编码：MySQL 方言生成的是 {@code LIMIT offset,count}，
     * 这在 SQLite 里**恰好**也合法，于是「跑得通」会掩盖「方言没切」这件事——
     * 一旦以后换成不兼容的写法就会静默出错。方言显式声明，问题在明处。
     */
    @Value("${mybatis.db-type:mysql}")
    private String dbType;

    @Bean
    public MybatisPlusInterceptor mybatisPlusInterceptor() {
        MybatisPlusInterceptor interceptor = new MybatisPlusInterceptor();
        interceptor.addInnerInterceptor(new PaginationInnerInterceptor(resolveDbType(dbType)));
        return interceptor;
    }

    /**
     * SQLite 专用：把「{@code byte[]} ↔ BLOB」的类型处理器换回 {@link ByteArrayTypeHandler}。
     *
     * <p><b>为什么必须换</b>：MyBatis 默认给「{@code byte[]} + JdbcType.BLOB」注册的是
     * {@code BlobTypeHandler}（见 {@code TypeHandlerRegistry} 构造器），而它内部调
     * {@code ResultSet#getBlob()}；sqlite-jdbc **压根没实现 {@code getBlob()}**，直接抛
     * {@code SQLFeatureNotSupportedException: not implemented by SQLite JDBC driver}
     * —— 实测 3.44.1.0 / 3.47.1.0 / 3.53.4.0 都一样，**与驱动版本无关**。
     *
     * <p>后果不是「读出来是空的」，而是**整条查询直接失败**：只要 SELECT 列表里带出
     * {@code image.file_data}（BLOB），该次查询就抛异常。落到接口上表现为
     * {@code GET /image/list}（大屏照片墙数据源）、{@code GET /image/raw/{id}}（大屏/邀请函
     * {@code <img>} 直链）、{@code GET /image/{id}}、{@code POST /admin/api/image/delete}
     * 全部返回 500 —— 也就是「照片墙 + 图片删除」在 SQLite 调试环境里整体不可用。
     *
     * <p>换成 {@link ByteArrayTypeHandler} 即可：它走 {@code ResultSet#getBytes()}
     * （sqlite-jdbc 正常实现），读与写都通。
     *
     * <p><b>只在 SQLite 方言下生效</b>：MySQL / H2 的 {@code getBlob()} 是完整实现，
     * 那里继续沿用 MyBatis 默认的 {@code BlobTypeHandler}（对超大字段用流式读取，
     * 内存更友好），**生产行为零变化**。
     */
    @Bean
    public ConfigurationCustomizer byteArrayBlobTypeHandlerCustomizer() {
        return configuration -> {
            if (resolveDbType(dbType) != DbType.SQLITE) {
                return;
            }
            TypeHandlerRegistry registry = configuration.getTypeHandlerRegistry();
            registry.register(byte[].class, JdbcType.BLOB, new ByteArrayTypeHandler());
            registry.register(byte[].class, JdbcType.LONGVARBINARY, new ByteArrayTypeHandler());
        };
    }

    /** 把配置里的方言名解析成 {@link DbType}；未知值回落 MySQL（容错优先，不因拼错而启动失败）。 */
    private static DbType resolveDbType(String raw) {
        String value = raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
        for (DbType candidate : DbType.values()) {
            if (candidate.name().equals(value)) {
                return candidate;
            }
        }
        return DbType.MYSQL;
    }
}
