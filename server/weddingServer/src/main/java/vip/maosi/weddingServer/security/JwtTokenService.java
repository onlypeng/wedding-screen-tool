package vip.maosi.weddingServer.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtBuilder;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;

/**
 * JWT 签发 / 解析 / 校验服务，基于 jjwt 0.12.6，算法 HS256。
 *
 * <p>载荷约定（见架构文档 §5.1）：
 * <ul>
 *   <li>{@code sub}：USER 为 openid，ADMIN 为字面量 "admin"；</li>
 *   <li>{@code role}：USER / ADMIN；</li>
 *   <li>{@code uid}：用户自增 id（仅 USER）；</li>
 *   <li>{@code iat} / {@code exp}：签发 / 过期时间。</li>
 * </ul>
 *
 * <p>解析失败（签名错误、过期、格式非法）统一抛出 {@link io.jsonwebtoken.JwtException}。
 *
 * @author Alex（工程师）
 */
@Service
public class JwtTokenService {

    /** 角色：普通用户。 */
    public static final String ROLE_USER = AuthContext.ROLE_USER;

    /** 角色：管理员。 */
    public static final String ROLE_ADMIN = AuthContext.ROLE_ADMIN;

    /** 管理端 Token 的 subject 字面量。 */
    public static final String ADMIN_SUBJECT = "admin";

    /** 自定义 Claim：角色。 */
    public static final String CLAIM_ROLE = "role";

    /** 自定义 Claim：用户 id。 */
    public static final String CLAIM_UID = "uid";

    private final JwtProp jwtProp;

    private final SecretKey secretKey;

    /**
     * 构造 JWT 服务。
     *
     * @param jwtProp JWT 配置（含 secret）
     */
    @Autowired
    public JwtTokenService(JwtProp jwtProp) {
        this.jwtProp = jwtProp;
        this.secretKey = Keys.hmacShaKeyFor(jwtProp.getSecret().getBytes(StandardCharsets.UTF_8));
    }

    /**
     * 签发小程序用户 Token（role=USER）。
     *
     * @param openid 用户 openid（作为 subject）
     * @param uid    用户自增 id
     * @return JWT 字符串
     */
    public String signUser(String openid, Integer uid) {
        return build(openid, ROLE_USER, uid, jwtProp.getUserExpire());
    }

    /**
     * 签发管理端 Token（role=ADMIN，subject="admin"）。
     *
     * @return JWT 字符串
     */
    public String signAdmin() {
        return build(ADMIN_SUBJECT, ROLE_ADMIN, null, jwtProp.getAdminExpire());
    }

    /**
     * 构建并签名 Token。
     *
     * @param subject       身份标识
     * @param role          角色
     * @param uid           用户 id（可为 null）
     * @param expireSeconds 有效期（秒）
     * @return JWT 字符串
     */
    private String build(String subject, String role, Integer uid, long expireSeconds) {
        final Date now = new Date();
        final Date expiration = new Date(now.getTime() + expireSeconds * 1000L);
        final JwtBuilder builder = Jwts.builder()
                .subject(subject)
                .claim(CLAIM_ROLE, role)
                .issuedAt(now)
                .expiration(expiration)
                .signWith(secretKey, Jwts.SIG.HS256);
        if (uid != null) {
            builder.claim(CLAIM_UID, uid);
        }
        return builder.compact();
    }

    /**
     * 解析并校验 Token（签名 + 过期）。
     *
     * @param token JWT 字符串
     * @return 载荷 {@link Claims}
     * @throws io.jsonwebtoken.JwtException 当 Token 无效、被篡改或已过期
     */
    public Claims parse(String token) {
        return Jwts.parser()
                .verifyWith(secretKey)
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }

    /**
     * 解析 Token 并转换为 {@link AuthContext.AuthInfo}。
     *
     * @param token JWT 字符串
     * @return 鉴权信息
     * @throws io.jsonwebtoken.JwtException 当 Token 无效、被篡改或已过期
     */
    public AuthContext.AuthInfo parseAuth(String token) {
        final Claims claims = parse(token);
        final String subject = claims.getSubject();
        final String role = claims.get(CLAIM_ROLE, String.class);
        final Integer uid = claims.get(CLAIM_UID, Integer.class);
        return new AuthContext.AuthInfo(subject, role, uid);
    }
}
