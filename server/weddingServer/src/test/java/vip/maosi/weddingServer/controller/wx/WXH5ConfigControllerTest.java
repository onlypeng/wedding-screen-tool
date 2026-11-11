package vip.maosi.weddingServer.controller.wx;

import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 分享卡片地址绝对化测试。
 *
 * <p>为什么值得单独立一份测试：微信分享「只有一段链接、没有卡片」最常见的锅
 * 就是 {@code imgUrl} 是个相对路径（后台选图存的是 `/image/raw/{id}`），
 * 而签名、标题、描述全都是对的 —— 从现象上极易误判成 JSSDK / 安全域名的问题。
 *
 * @author Alex（工程师，分享卡片排障）
 */
class WXH5ConfigControllerTest {

    private static HttpServletRequest req(String host, String proto) {
        MockHttpServletRequest r = new MockHttpServletRequest();
        r.setScheme("http");
        r.setServerName("127.0.0.1");
        r.setServerPort(8899);
        if (host != null) r.addHeader("Host", host);
        if (proto != null) r.addHeader("X-Forwarded-Proto", proto);
        return r;
    }

    @Test
    @DisplayName("[0] 反向验证：不补域名，相对路径就还是相对路径（微信拿不到图）")
    void relativeStaysBroken() {
        assertThat(WXH5ConfigController.absolute("/image/raw/37", null))
            .isEqualTo("/image/raw/37");
    }

    @Test
    @DisplayName("[1] 相对路径按基准域名补齐")
    void relativeBecomesAbsolute() {
        assertThat(WXH5ConfigController.absolute("/image/raw/37", "https://ws.ylpxz.top"))
            .isEqualTo("https://ws.ylpxz.top/image/raw/37");
        // 没带前导斜杠也要能补（后台手填 `image/raw/37` 的情况）
        assertThat(WXH5ConfigController.absolute("image/raw/37", "https://ws.ylpxz.top"))
            .isEqualTo("https://ws.ylpxz.top/image/raw/37");
    }

    @Test
    @DisplayName("[2] 已经是绝对地址的保持原样（不重复拼域名）")
    void absoluteKept() {
        String url = "https://ws.ylpxz.top/image/raw/37";
        assertThat(WXH5ConfigController.absolute(url, "https://ws.ylpxz.top")).isEqualTo(url);
        // http 也是合法绝对地址，不能被改成 https（站点可能是内网 http 部署）
        assertThat(WXH5ConfigController.absolute("http://a.com/x.png", "https://b.com"))
            .isEqualTo("http://a.com/x.png");
    }

    @Test
    @DisplayName("[3] 协议相对 //host/path 跟着基准域名的协议")
    void protocolRelative() {
        assertThat(WXH5ConfigController.absolute("//cdn.com/x.png", "https://ws.ylpxz.top"))
            .isEqualTo("https://cdn.com/x.png");
        assertThat(WXH5ConfigController.absolute("//cdn.com/x.png", "http://a.com"))
            .isEqualTo("http://cdn.com/x.png");
    }

    @Test
    @DisplayName("[4] 空值原样返回（null 不会拼成字符串 null）")
    void blankKept() {
        assertThat(WXH5ConfigController.absolute(null, "https://a.com")).isNull();
        assertThat(WXH5ConfigController.absolute("  ", "https://a.com")).isEqualTo("  ");
    }

    @Test
    @DisplayName("[5] origin 优先取 share.link 自带的对外域名")
    void originFromLink() {
        String origin = WXH5ConfigController.originOf(
            "https://ws.ylpxz.top/invitation", req("127.0.0.1:8899", null));
        assertThat(origin).isEqualTo("https://ws.ylpxz.top");
    }

    @Test
    @DisplayName("[6] link 也相对时退回反代头（X-Forwarded-Proto / Host）")
    void originFromHeaders() {
        assertThat(WXH5ConfigController.originOf("/invitation", req("ws.ylpxz.top", "https")))
            .isEqualTo("https://ws.ylpxz.top");
        // 没有反代头就退回 Servlet 自身（本地直连的常见形态）
        assertThat(WXH5ConfigController.originOf(null, req(null, null)))
            .isEqualTo("http://127.0.0.1:8899");
    }

    @Test
    @DisplayName("[7] link 配了个解析不了的值，不至于抛异常")
    void brokenLinkNoThrow() {
        assertThat(WXH5ConfigController.originOf("https://", req("ws.ylpxz.top", "https")))
            .isEqualTo("https://ws.ylpxz.top");
    }
}
