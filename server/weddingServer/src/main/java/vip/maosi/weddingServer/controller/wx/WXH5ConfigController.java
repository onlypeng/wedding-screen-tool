package vip.maosi.weddingServer.controller.wx;

import jakarta.servlet.http.HttpServletRequest;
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
        String jsapi_ticket = weJsApiTicket.getTicket();
        Map<String, String> ret = signUtils.sign(jsapi_ticket, url);
        val share = sitePublicConfigService.effectiveShare();
        ret.put("link", firstNonBlank(share.getLink(), shareConfigProp.getLink())); // 跳转链接
        ret.put("title", firstNonBlank(share.getTitle(), shareConfigProp.getTitle())); // 标题
        ret.put("desc", firstNonBlank(share.getDesc(), shareConfigProp.getDesc())); // 描述
        ret.put("imgUrl", firstNonBlank(share.getImageUrl(), shareConfigProp.getImageUrl())); // 图片地址
        return RGenerator.resSuccess(ret);
    }

    /** 依次取第一个非空值；都为空返回 null（保持旧形状，由前端兜底） */
    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v;
        }
        return null;
    }
}
