package vip.maosi.weddingServer.controller.wx;

import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.meta.ShareConfigProp;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.wx.WeJsApiTicket;
import vip.maosi.weddingServer.util.SignUtils;

import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/wxconfig")
@EnableConfigurationProperties(ShareConfigProp.class)
public class WXH5ConfigController {

    @Autowired
    SignUtils signUtils;
    @Autowired
    WeJsApiTicket weJsApiTicket;
    @Autowired
    ShareConfigProp shareConfigProp;
    /** 站点公开配置（yaml 默认值 + 管理台覆盖值深合并） */
    @Autowired
    SitePublicConfigService sitePublicConfigService;

    /**
     * 公众号 H5 分享配置。
     *
     * <p>P4-07：share 文案的数据源升级为站点配置三层——share 段经
     * {@link SitePublicConfigService#effectiveShare()} 取「yaml 默认 + 覆盖值合并」结果，
     * 管理台改了分享文案无需重启。合并结果某项为空时回退旧键 {@code share.*}（Q10 兼容）。
     */
    @GetMapping("/getH5Config")
    public ResEntity<Map<String, String>> getH5Config(HttpServletRequest request, String url) {
        if (StringUtils.isEmpty(url)) return RGenerator.resCustom(-1, "完整url不能为空");
        /*
          公众号凭证是占位值（`xxxx…`）时**立刻返回**，不要往下走。

          原因：`getTicket()` 在 ticket 为空时会 `latch.await(60s)` 等定时任务刷新，
          而这个接口每次进入邀请函都会被请求一次（分享卡片 + 导航的 wx.openLocation）。
          占位配置下等于每次访问挂住一个 Tomcat 线程 60 秒，几个人同时打开就能把池子占满。
          前端拿到 -1 会把 `window.__WX_SDK__.ok` 置假，直接走「复制地址 / 去浏览器」兜底。
        */
        if (!sitePublicConfigService.isPublicProgramConfigured()) {
            return RGenerator.resCustom(-1, "公众号未配置，JS-SDK 不可用");
        }
        String jsapi_ticket = weJsApiTicket.getTicket();
        /*
          ticket 为空时**不要下发签名**（2026-11-05）。

          用空 ticket 算出来的 SHA-1 看起来完全正常，但它必然让前端的 `wx.config`
          报 `invalid signature` —— 现场只能看到「分享卡片不生效 / 拉起地图没反应」，
          而真正的原因（公众号 IP 白名单 40164、凭证过期、公众号未认证）被完全掩盖。
          这里直接返回业务错误，前端的 `wx.js` 会走 `no-signature` 分支并如实降级到面板。
        */
        if (StringUtils.isEmpty(jsapi_ticket)) {
            log.warn("jsapi_ticket 为空，拒绝下发签名（检查公众号 IP 白名单 errcode=40164 / 凭证 / 认证状态）");
            return RGenerator.resCustom(-1, "微信 jsapi_ticket 不可用，请在服务端检查公众号配置与 IP 白名单");
        }
        Map<String, String> ret = signUtils.sign(jsapi_ticket, url);
        val share = sitePublicConfigService.effectiveShare();

        /*
          分享图与跳转链接**必须是绝对地址**才能被微信客户端用。

          后台「微信分享卡片」里选图存的是图片库的 `/image/raw/{id}`（相对路径），
          原样下发给 JS-SDK 的话，客户端拿到的就是一个没有协议和域名的字符串 ——
          图片下载失败，分享卡片直接退化成一条光秃秃的链接（看着像「分享没生效」，
          而签名、标题、描述其实全都是对的，最容易误判成 JSSDK 配置问题）。

          基准域名按可靠程度取：share.link 自带的域名（用户在后台配的就是对外域名）
          优先；它也是相对的就退回反代头 X-Forwarded-*；再退到 Servlet 的 scheme/host。
        */
        String rawLink = firstNonBlank(share.getLink(), shareConfigProp.getLink());
        String origin = originOf(rawLink, request);
        ret.put("link", absolute(rawLink, origin));            // 跳转链接
        ret.put("title", firstNonBlank(share.getTitle(), shareConfigProp.getTitle())); // 标题
        ret.put("desc", firstNonBlank(share.getDesc(), shareConfigProp.getDesc()));   // 描述
        ret.put("imgUrl", absolute(firstNonBlank(share.getImageUrl(), shareConfigProp.getImageUrl()), origin));
        return RGenerator.resSuccess(ret);
    }

    /**
     * 相对地址补成绝对地址；本来就是绝对的、或拿不到基准域名时原样返回。
     *
     * <p>拿不到域名时**不猜**：返回原值由前端兜底，比拼出一个错的域名好排查。
     */
    static String absolute(String value, String origin) {
        if (value == null || value.isBlank()) return value;
        String v = value.trim();
        if (v.startsWith("http://") || v.startsWith("https://") || v.startsWith("data:")) return v;
        if (origin == null || origin.isBlank()) return v;
        if (v.startsWith("//")) {
            // 协议相对（//host/path）：跟着基准域名的协议走
            return (origin.startsWith("https") ? "https:" : "http:") + v;
        }
        return origin + (v.startsWith("/") ? v : "/" + v);
    }

    /** 推断对外访问的 origin（协议 + 域名 + 端口） */
    static String originOf(String link, HttpServletRequest request) {
        if (link != null && (link.startsWith("http://") || link.startsWith("https://"))) {
            try {
                val uri = new java.net.URI(link.trim());
                // authority 可能是空串（`https://` 这种残缺值也能解析通过），必须判非空
                if (uri.getScheme() != null && StringUtils.isNotBlank(uri.getAuthority())) {
                    return uri.getScheme() + "://" + uri.getAuthority();
                }
            } catch (Exception ignored) {
                // 配了个解析不了的 link：继续往下用请求头推断
            }
        }
        if (request == null) return "";
        String proto = firstNonBlank(request.getHeader("X-Forwarded-Proto"), request.getScheme());
        String host = firstNonBlank(request.getHeader("X-Forwarded-Host"), request.getHeader("Host"));
        if (host == null || host.isBlank()) {
            host = request.getServerName() + (request.getServerPort() > 0 ? ":" + request.getServerPort() : "");
        }
        return proto + "://" + host;
    }

    /** 依次取第一个非空值；都为空返回 null（保持旧形状，由前端兜底） */
    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v;
        }
        return null;
    }
}
