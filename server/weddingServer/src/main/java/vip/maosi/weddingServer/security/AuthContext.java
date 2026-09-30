package vip.maosi.weddingServer.security;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 当前请求的鉴权上下文，基于 {@link ThreadLocal} 保存。
 *
 * <p>由 {@link JwtAuthFilter} 在 Token 校验通过后写入，并在请求结束时（{@code finally}）
 * 调用 {@link #clear()} 清理，避免线程复用导致身份串号。
 *
 * <p>Controller 层通过 {@link #getOpenid()} / {@link #getRole()} / {@link #getUid()} 获取
 * 当前用户身份，替代旧的 {@code request.getHeader("openid")} 方式。
 *
 * @author Alex（工程师）
 */
public final class AuthContext {

    /** 角色：普通用户（小程序）。 */
    public static final String ROLE_USER = "USER";

    /** 角色：管理员。 */
    public static final String ROLE_ADMIN = "ADMIN";

    private static final ThreadLocal<AuthInfo> HOLDER = new ThreadLocal<>();

    private AuthContext() {
    }

    /**
     * 写入当前线程的鉴权信息。
     *
     * @param authInfo 鉴权信息
     */
    public static void set(AuthInfo authInfo) {
        HOLDER.set(authInfo);
    }

    /**
     * 读取当前线程的鉴权信息。
     *
     * @return 鉴权信息，未认证时返回 {@code null}
     */
    public static AuthInfo get() {
        return HOLDER.get();
    }

    /**
     * 清理当前线程的鉴权信息。
     */
    public static void clear() {
        HOLDER.remove();
    }

    /**
     * 是否已认证。
     *
     * @return true 表示当前请求携带了合法 Token
     */
    public static boolean isAuthenticated() {
        return HOLDER.get() != null;
    }

    /**
     * 获取当前用户 openid（即 JWT subject）。
     *
     * @return openid，未认证时返回 {@code null}
     */
    public static String getOpenid() {
        AuthInfo info = HOLDER.get();
        return info == null ? null : info.getSubject();
    }

    /**
     * 获取当前用户角色。
     *
     * @return 角色，未认证时返回 {@code null}
     */
    public static String getRole() {
        AuthInfo info = HOLDER.get();
        return info == null ? null : info.getRole();
    }

    /**
     * 获取当前用户自增 id（仅 USER 角色有值）。
     *
     * @return uid，未认证或 ADMIN 时返回 {@code null}
     */
    public static Integer getUid() {
        AuthInfo info = HOLDER.get();
        return info == null ? null : info.getUid();
    }

    /**
     * 当前请求是否为管理员。
     *
     * @return true 表示 role=ADMIN
     */
    public static boolean isAdmin() {
        return ROLE_ADMIN.equals(getRole());
    }

    /**
     * 当前请求是否为普通用户。
     *
     * @return true 表示 role=USER
     */
    public static boolean isUser() {
        return ROLE_USER.equals(getRole());
    }

    /**
     * 鉴权信息载体：subject / role / uid。
     */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class AuthInfo {
        /** 身份标识：USER 为 openid，ADMIN 为字面量 "admin"。 */
        private String subject;
        /** 角色：USER / ADMIN。 */
        private String role;
        /** 用户自增 id（仅 USER）。 */
        private Integer uid;
    }
}
