package vip.maosi.weddingServer.meta;

import lombok.Data;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;

/**
 * 旧版管理端配置键的兼容读取（Q10 定案：键已并入 {@code site:} 段，旧键保留一个版本期）。
 *
 * <p>新代码一律读 {@link SiteConfigProp}（{@code site.admin.password} 等，
 * yaml 占位符链 {@code ${SITE_ADMIN_PASSWORD:${admin-password:}}} 已保证环境变量优先、
 * 旧键兜底）。本类仅在：
 * <ul>
 *     <li>{@code /manage/login} 的密码回退链（site.admin.password 为空时取旧键）；</li>
 *     <li>既有测试与兼容代码的注入点</li>
 * </ul>
 * 继续使用；下个版本删除。
 *
 * @author Alex（工程师）
 */
@Data
@Configuration
public class AdminPasswordConfigProp {

    /** 旧顶层键 admin-password（兼容读取；新值来自 site.admin.password） */
    @Value("${admin-password:}")
    private String adminPassword;

    /** 旧顶层键 send-bullet-able（兼容读取；运行态数据源已改 SiteRuntimeState） */
    @Value("${send-bullet-able:true}")
    private boolean sendBulletAble;
}
