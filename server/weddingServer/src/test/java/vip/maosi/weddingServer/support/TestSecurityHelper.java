package vip.maosi.weddingServer.support;

import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;

import java.util.List;

/**
 * 测试鉴权工具：构造与 {@code application-test.yaml} 一致的 JwtProp，并生成合法 Token。
 *
 * <p>注意：{@link #TEST_SECRET} 必须与 {@code src/test/resources/application-test.yaml}
 * 中 {@code jwt.secret} 完全一致，否则 Token 无法通过服务端校验。
 *
 * @author Alex（工程师）
 */
public final class TestSecurityHelper {

    /** 测试密钥（≥32 字节，满足 HS256 要求）。 */
    public static final String TEST_SECRET = "test-secret-key-0123456789-abcdefghijklmnop";

    /** 用户 Token 有效期（秒）。 */
    public static final long USER_EXPIRE = 604800L;

    /** 管理端 Token 有效期（秒）。 */
    public static final long ADMIN_EXPIRE = 7200L;

    private TestSecurityHelper() {
    }

    /**
     * 构造测试用 JwtProp（白名单与生产一致）。
     *
     * @return JwtProp
     */
    public static JwtProp jwtProp() {
        JwtProp prop = new JwtProp();
        prop.setSecret(TEST_SECRET);
        prop.setUserExpire(USER_EXPIRE);
        prop.setAdminExpire(ADMIN_EXPIRE);
        prop.setWhiteList(List.of(
                "/wx/silentLogin",
                "/wxconfig/getH5Config",
                "/activity/getActivityPrizes",
                "/activity/getActivityWinList",
                "/bullet/getBulletList",
                "/image/list",
                "/manage/login",
                "/manage/setting",
                "/config/**",
                "/media/list",
                "/media/raw/**",
                "/media/meta",
                "/image/raw/**",
                "/ws/weddingShow",
                "/error",
                "/favicon.ico"
        ));
        return prop;
    }

    /**
     * 构造使用指定密钥的 JwtProp（用于错误密钥校验测试）。
     *
     * @param secret 自定义密钥
     * @return JwtProp
     */
    public static JwtProp jwtPropWithSecret(String secret) {
        JwtProp prop = jwtProp();
        prop.setSecret(secret);
        return prop;
    }

    /**
     * 基于测试配置构造 JwtTokenService。
     *
     * @return JwtTokenService
     */
    public static JwtTokenService tokenService() {
        return new JwtTokenService(jwtProp());
    }

    /**
     * 生成合法 USER Token。
     *
     * @param openid openid
     * @param uid    用户 id
     * @return JWT
     */
    public static String userToken(String openid, Integer uid) {
        return tokenService().signUser(openid, uid);
    }

    /**
     * 生成合法 ADMIN Token。
     *
     * @return JWT
     */
    public static String adminToken() {
        return tokenService().signAdmin();
    }

    /**
     * 拼接 Authorization 请求头值。
     *
     * @param token JWT
     * @return {@code "Bearer <token>"}
     */
    public static String bearer(String token) {
        return "Bearer " + token;
    }
}
