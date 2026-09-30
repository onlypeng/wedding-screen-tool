package vip.maosi.weddingServer.security;

import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * JWT 鉴权相关配置项（前缀 {@code jwt}）。
 *
 * <p>对应 {@code application*.yaml} 中的：
 * <pre>
 * jwt:
 *   secret: &lt;强随机串，≥32 字节&gt;
 *   user-expire: 604800   # 小程序用户 Token 有效期（秒）
 *   admin-expire: 7200    # 管理端 Token 有效期（秒）
 *   white-list:
 *     - /wx/silentLogin
 *     - ...
 * </pre>
 *
 * <p>该类本身不标注 {@code @Component}，由 {@code FilterConfig} 通过
 * {@code @EnableConfigurationProperties(JwtProp.class)} 注册，避免与组件扫描重复注册。
 *
 * @author Alex（工程师）
 */
@Getter
@Setter
@ConfigurationProperties(prefix = "jwt")
public class JwtProp {

    /** HMAC-SHA256 签名密钥，长度必须 ≥32 字节（256 bit）。 */
    private String secret = "change-me-please-32bytes-min-secret";

    /** 小程序用户 Token 有效期（秒），默认 7 天。 */
    private long userExpire = 604800L;

    /** 管理端 Token 有效期（秒），默认 2 小时。 */
    private long adminExpire = 7200L;

    /** 白名单路径（Ant 风格），无需 Token 即可访问。 */
    private List<String> whiteList = new ArrayList<>();
}
