package vip.maosi.weddingServer.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.http.MediaType;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.filter.OncePerRequestFilter;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.util.JsonUtils;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.regex.Pattern;

/**
 * JWT 鉴权过滤器（{@link OncePerRequestFilter}）。
 *
 * <p>执行流程（见架构文档 §5.3）：
 * <ol>
 *   <li>CORS 预检（OPTIONS）直接放行；</li>
 *   <li>白名单路径（{@code jwt.white-list} + 正则 {@code ^/image/\d+$}）放行；</li>
 *   <li>读取 {@code Authorization: Bearer <token>}，缺失 / 非法 / 过期 → 401；</li>
 *   <li>校验通过 → 写入 {@link AuthContext}；</li>
 *   <li>访问管理接口且 role≠ADMIN → 403；</li>
 *   <li>{@code finally} 清理 {@link AuthContext}。</li>
 * </ol>
 *
 * <p>本类由 {@code FilterConfig} 以 Bean 形式创建并注册（非 {@code @Component}），
 * 通过 {@code FilterRegistrationBean} 控制 URL 与顺序。
 *
 * @author Alex（工程师）
 */
@Slf4j
public class JwtAuthFilter extends OncePerRequestFilter {

    /** 鉴权请求头名称。 */
    public static final String HEADER = "Authorization";

    /** Bearer 前缀（含尾随空格）。 */
    public static final String BEARER_PREFIX = "Bearer ";

    /** 仅数字 id 的图片详情路径放行，避免误放行 /image/upload 等。 */
    private static final Pattern IMAGE_ID_PATTERN = Pattern.compile("^/image/\\d+$");

    /** 图片直链（新增，公开读）：与既有 ^/image/\d+$ 互斥无歧义。 */
    private static final Pattern IMAGE_RAW_ID_PATTERN = Pattern.compile("^/image/raw/\\d+$");

    /** 需要 ADMIN 角色才能访问的路径。 */
    private static final List<String> ADMIN_PATHS = List.of(
            "/manage/isget",
            "/bullet/banUserByBulletId",
            "/image/upload",
            "/image/deleteImage",
            "/image/sendImgsToDisplay",
            // P1 新增：管理台 API 族统一前缀（login 挂在 /manage 下，无需豁免）
            "/admin/api/**",
            // 曲库的写操作（list / raw / meta 为公开读，见白名单）
            "/media/upload",
            "/media/rename",
            "/media/delete",
            "/media/screen-batch",
            // 时长回填（docs/08 §2.3，二期）：读待回填清单与写时长都需 ADMIN
            "/media/duration",
            "/media/duration/pending"
    );

    private final JwtProp jwtProp;

    private final JwtTokenService jwtTokenService;

    private final AntPathMatcher pathMatcher = new AntPathMatcher();

    public JwtAuthFilter(JwtProp jwtProp, JwtTokenService jwtTokenService) {
        this.jwtProp = jwtProp;
        this.jwtTokenService = jwtTokenService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        final String method = request.getMethod();
        final String path = resolvePath(request);

        // 1. CORS 预检直接放行（交给上游 CorsFilter）
        if ("OPTIONS".equalsIgnoreCase(method)) {
            filterChain.doFilter(request, response);
            return;
        }

        // 2. 白名单放行（无身份）
        if (isWhiteListed(path)) {
            filterChain.doFilter(request, response);
            return;
        }

        // 3. 解析并校验 Authorization
        final String header = request.getHeader(HEADER);
        if (StringUtils.isEmpty(header) || !header.startsWith(BEARER_PREFIX)) {
            writeJson(response, HttpServletResponse.SC_UNAUTHORIZED, RGenerator.resUnauthorized());
            return;
        }
        final String token = header.substring(BEARER_PREFIX.length()).trim();
        final AuthContext.AuthInfo authInfo;
        try {
            authInfo = jwtTokenService.parseAuth(token);
        } catch (Exception e) {
            log.debug("JWT 校验失败, path={}, reason={}", path, e.getMessage());
            writeJson(response, HttpServletResponse.SC_UNAUTHORIZED, RGenerator.resUnauthorized());
            return;
        }

        AuthContext.set(authInfo);
        try {
            // 4. 管理接口角色校验
            if (isAdminPath(path) && !AuthContext.ROLE_ADMIN.equals(authInfo.getRole())) {
                writeJson(response, HttpServletResponse.SC_FORBIDDEN, RGenerator.resForbidden());
                return;
            }
            filterChain.doFilter(request, response);
        } finally {
            AuthContext.clear();
        }
    }

    /**
     * 解析请求路径（去除 contextPath）。
     *
     * @param request 请求
     * @return 归一化后的路径，如 {@code /activity/joinActivity}
     */
    private String resolvePath(HttpServletRequest request) {
        String uri = request.getRequestURI();
        final String contextPath = request.getContextPath();
        if (StringUtils.isNotEmpty(contextPath) && uri.startsWith(contextPath)) {
            uri = uri.substring(contextPath.length());
        }
        return uri;
    }

    /**
     * 判断路径是否命中白名单（含 {@code ^/image/\d+$} 正则）。
     *
     * @param path 请求路径
     * @return true 表示无需 Token
     */
    private boolean isWhiteListed(String path) {
        if (IMAGE_ID_PATTERN.matcher(path).matches()) {
            return true;
        }
        if (IMAGE_RAW_ID_PATTERN.matcher(path).matches()) {
            return true;
        }
        final List<String> whiteList = jwtProp.getWhiteList();
        if (whiteList == null || whiteList.isEmpty()) {
            return false;
        }
        for (String pattern : whiteList) {
            if (pathMatcher.match(pattern, path)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 判断路径是否需要 ADMIN 角色。
     *
     * @param path 请求路径
     * @return true 表示需 role=ADMIN
     */
    private boolean isAdminPath(String path) {
        for (String adminPath : ADMIN_PATHS) {
            if (pathMatcher.match(adminPath, path)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 以统一响应体写回结果。
     *
     * @param response HTTP 响应
     * @param status   HTTP 状态码
     * @param body     响应体对象（{@code ResEntity}）
     * @throws IOException 写回失败
     */
    private void writeJson(HttpServletResponse response, int status, Object body) throws IOException {
        response.setStatus(status);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write(JsonUtils.toJson(body));
    }
}
