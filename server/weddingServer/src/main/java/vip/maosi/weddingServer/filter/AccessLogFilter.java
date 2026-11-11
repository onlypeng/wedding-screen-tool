package vip.maosi.weddingServer.filter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 访问日志（可观测性缺口：此前 Spring 无 access log，「手机请求到没到」
 * 只能靠猜——现场排查时这是最疼的一环）。
 *
 * <p>每个请求一行：{@code [access] 200 GET /config/public 8ms ua=...}。
 * 三条刻意的设计：
 * <ul>
 *   <li><b>跳过静态/二进制资源</b>（{@code /invite/**}、图片/媒体/头像直链、
 *       常见静态后缀）：一张邀请函首页要拉 20+ 张图，全记等于把日志冲爆，
 *       真正要看的「请求到没到」是 API 调用；</li>
 *   <li><b>查询串脱敏</b>：{@code pwd/token/code/secret/key/ak} 这类参数的值
 *       一律打码 —— 日志会进文件、会被翻出来给人看，不能变成第二个泄露面
 *       （管理密码刚从 GET query 搬进 body，不能再从日志漏出去）；</li>
 *   <li><b>UA 截断</b>：某些安卓 WebView 的 UA 有几百字节长，截到 80。</li>
 * </ul>
 *
 * <p>由 {@code FilterConfig} 以 Bean 形式注册（顺序在 JWT 之外层：
 * 要看到鉴权短路后的 401，而不是链路里的中间状态）。
 */
@Slf4j
public class AccessLogFilter extends OncePerRequestFilter {

    /** 查询串里要打码的参数名（不区分大小写）。 */
    private static final Pattern SENSITIVE = Pattern.compile(
            "(?i)\\b(pwd|password|token|code|secret|key|ak)\\b=[^&]*");

    /** 二进制资源前缀：图片/媒体/头像直链，记了只会把日志冲爆。 */
    private static final String[] SKIP_PREFIX = {"/image/", "/media/", "/avatar/"};

    /**
     * {@code /invite/} 下的**静态**子目录（8 套模板 + 公共资源）。
     *
     * <p>为什么不直接跳过整个 {@code /invite/}：宾客回执 API（{@code /invite/rsvp*}
     * 就在这个前缀下 —— 那恰是现场排查时最想看到的请求（「手机提交到没到」）。
     * 宁可多记几条模板页噪音，不能把 API 请求静默吞掉。
     */
    private static final java.util.Set<String> INVITE_STATIC_SEGMENTS = java.util.Set.of(
            "chinese", "cream", "film", "forest", "garden", "ins", "modern", "night", "public");

    /** 常见静态后缀（Next 的 /_next/**、sourcemap、字体、图标都算）。 */
    private static final String[] SKIP_SUFFIX = {
            ".js", ".css", ".png", ".jpg", ".jpeg", ".svg", ".ico", ".html",
            ".woff", ".woff2", ".ttf", ".map", ".mp3", ".mp4", ".webp",
    };

    private static final int UA_MAX = 80;

    private final boolean enabled;

    public AccessLogFilter(boolean enabled) {
        this.enabled = enabled;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        if (!enabled || shouldSkip(request.getRequestURI())) {
            chain.doFilter(request, response);
            return;
        }
        final long t0 = System.nanoTime();
        try {
            chain.doFilter(request, response);
        } finally {
            // finally 里记：链路抛异常也要留下「到这个请求、挂了」这一行
            final long ms = (System.nanoTime() - t0) / 1_000_000;
            log.info("[access] {} {} {} {}ms ua={}",
                    request.getMethod(),
                    redactUri(request),
                    response.getStatus(),
                    ms,
                    formatUa(request.getHeader("User-Agent")));
        }
    }

    /** 这个路径要不要跳过（静态/二进制资源）。包可见 ⇒ 单测直接钉。 */
    static boolean shouldSkip(String uri) {
        if (uri == null || uri.isEmpty()) return true;
        for (String p : SKIP_PREFIX) {
            if (uri.startsWith(p)) return true;
        }
        if (uri.startsWith("/invite/")) {
            // /invite/ 下：静态目录段（模板/公共资源）跳过；其余（如 /invite/rsvp）
            // 与壳页（frame.html）继续走下边的后缀判断
            final int slash = uri.indexOf('/', 8);
            final String seg = slash < 0 ? uri.substring(8) : uri.substring(8, slash);
            if (INVITE_STATIC_SEGMENTS.contains(seg)) return true;
        }
        final String lower = uri.toLowerCase();
        for (String s : SKIP_SUFFIX) {
            if (lower.endsWith(s)) return true;
        }
        return false;
    }

    /** URI + 脱敏后的查询串。 */
    static String redactUri(HttpServletRequest request) {
        final String uri = request.getRequestURI();
        final String qs = request.getQueryString();
        return qs == null || qs.isEmpty() ? uri : uri + "?" + redact(qs);
    }

    /** 查询串脱敏：敏感参数的值换成 {@code ***}（参数名留着，看得出传过什么）。 */
    static String redact(String queryString) {
        if (queryString == null || queryString.isEmpty()) return "";
        final Matcher m = SENSITIVE.matcher(queryString);
        return m.replaceAll("$1=***");
    }

    /** UA 截断（null → "-"）。 */
    static String formatUa(String ua) {
        if (ua == null || ua.isEmpty()) return "-";
        final String flat = ua.replaceAll("[\\r\\n\\t]", " ").trim();
        return flat.length() > UA_MAX ? flat.substring(0, UA_MAX) + "…" : flat;
    }
}
