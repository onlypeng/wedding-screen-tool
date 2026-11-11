package vip.maosi.weddingServer.filter;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockFilterChain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@link AccessLogFilter} 契约：静态/二进制资源不记（否则日志被图片冲爆）、
 * 查询串脱敏（日志不能变成第二个口令泄露面）、UA 截断、enabled=false 全静默、
 * 链路抛异常也要留下那一行。
 *
 * <p>为什么值得单测：这个过滤器坏了没有任何功能会报错 —— 只是「现场排查时
 * 发现日志里什么都没有」，或者反过来「口令出现在日志里」。两种都是静默事故。
 */
class AccessLogFilterTest {

    private ch.qos.logback.classic.Logger logger;
    private ListAppender<ILoggingEvent> appender;

    @BeforeEach
    void attachAppender() {
        logger = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger(AccessLogFilter.class);
        appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
    }

    @AfterEach
    void detachAppender() {
        logger.detachAppender(appender);
    }

    private String logged() {
        return appender.list.isEmpty() ? "" : appender.list.get(appender.list.size() - 1).getFormattedMessage();
    }

    @Test
    @DisplayName("跳过规则：静态/二进制资源不记，API 调用记")
    void shouldSkip_shouldMatchStaticAndBinaryOnly() {
        assertTrue(AccessLogFilter.shouldSkip("/invite/film/"), "模板页静态资源");
        assertTrue(AccessLogFilter.shouldSkip("/invite/public/js/x.js"), "模板公共资源");
        assertTrue(AccessLogFilter.shouldSkip("/invite/frame.html"), "桌面壳页");
        assertTrue(AccessLogFilter.shouldSkip("/image/thumb/53"), "图片直链");
        assertTrue(AccessLogFilter.shouldSkip("/media/raw/9"), "媒体直链");
        assertTrue(AccessLogFilter.shouldSkip("/avatar/raw/abc"), "头像直链");
        assertTrue(AccessLogFilter.shouldSkip("/_next/static/chunks/main.js"), "Next 静态产物");
        assertTrue(AccessLogFilter.shouldSkip("/favicon.ico"), "图标");
        assertFalse(AccessLogFilter.shouldSkip("/config/public"), "公开配置（要记）");
        assertFalse(AccessLogFilter.shouldSkip("/invite/rsvp"), "回执提交（要记——曾因 /invite/ 前缀被误杀）");
        assertFalse(AccessLogFilter.shouldSkip("/invite/rsvp/mine"), "我的回执（要记）");
        assertFalse(AccessLogFilter.shouldSkip("/admin/api/overview"), "管理接口（要记）");
        assertFalse(AccessLogFilter.shouldSkip("/ws/weddingShow"), "WS 握手（要记）");
    }

    @Test
    @DisplayName("脱敏：pwd/token/code 等参数的值打码，参数名留着")
    void redact_shouldMaskSensitiveValues() {
        assertEquals("pwd=***", AccessLogFilter.redact("pwd=test-admin-pwd"));
        assertEquals("token=***&type=music", AccessLogFilter.redact("token=eyJhbGci&type=music"));
        assertEquals("code=***", AccessLogFilter.redact("code=0a1b2c"));
        assertEquals("ak=***", AccessLogFilter.redact("ak=BDFa1f2g3h"));
        assertEquals("type=music&current=62.5",
                AccessLogFilter.redact("type=music&current=62.5"), "非敏感参数原样");
        assertEquals("", AccessLogFilter.redact(null));
    }

    @Test
    @DisplayName("UA：null 兜底、换行压平、超长截断")
    void formatUa_shouldFlattenAndTruncate() {
        assertEquals("-", AccessLogFilter.formatUa(null));
        assertEquals("Mozilla/5.0", AccessLogFilter.formatUa("Mozilla/5.0"));
        assertFalse(AccessLogFilter.formatUa("a\nb\tc").contains("\n"), "换行/制表符要压掉");
        String long_ = "x".repeat(200);
        assertTrue(AccessLogFilter.formatUa(long_).length() <= 81, "截到 80 + 省略号");
    }

    @Test
    @DisplayName("往返：记一行 [access] GET /config/public 200 …ms ua=…")
    void doFilter_shouldLogOneLine() throws Exception {
        AccessLogFilter filter = new AccessLogFilter(true);
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/config/public");
        req.addHeader("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)");
        MockHttpServletResponse res = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(req, res, chain);

        assertTrue(chain.getRequest() != null, "链路必须继续");
        String line = logged();
        assertTrue(line.contains("[access] GET /config/public 200"), line);
        assertTrue(line.contains("ms ua=Mozilla/5.0"), line);
    }

    @Test
    @DisplayName("往返：查询串脱敏进日志（URI 带 pwd 也不泄露）")
    void doFilter_shouldRedactQueryInLog() throws Exception {
        AccessLogFilter filter = new AccessLogFilter(true);
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/some/api");
        req.setQueryString("pwd=super-secret&type=music");
        MockHttpServletResponse res = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(req, res, chain);

        String line = logged();
        assertTrue(line.contains("pwd=***"), line);
        assertFalse(line.contains("super-secret"), "口令绝不能进日志：" + line);
    }

    @Test
    @DisplayName("往返：静态资源一个字都不记（防图片洪水）")
    void doFilter_shouldSkipStaticPaths() throws Exception {
        AccessLogFilter filter = new AccessLogFilter(true);
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/image/thumb/53");
        MockHttpServletResponse res = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(req, res, chain);

        assertTrue(appender.list.isEmpty(), "静态资源不应产生日志");
    }

    @Test
    @DisplayName("往返：enabled=false 全静默")
    void doFilter_disabled_shouldBeSilent() throws Exception {
        AccessLogFilter filter = new AccessLogFilter(false);
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/config/public");
        MockHttpServletResponse res = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(req, res, chain);

        assertTrue(appender.list.isEmpty(), "关闭时不该有日志");
        assertTrue(chain.getRequest() != null, "链路照常继续");
    }
}
