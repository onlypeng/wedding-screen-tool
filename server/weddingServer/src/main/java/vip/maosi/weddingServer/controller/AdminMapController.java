package vip.maosi.weddingServer.controller;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.MapPlaceDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.MapPlaceService;

import java.util.List;

/**
 * 管理台 · 地图地点搜索与逆地理编码（邀请函「婚礼地点」选点用）。
 *
 * <p>挂在 {@code /admin/api/map} 下：{@code JwtAuthFilter} 的 {@code /admin/api/**} 规则
 * 已经要求 ADMIN，同源转发也已由 {@code next.config.mjs} 的 {@code /admin/api/:path*} 覆盖，
 * 所以新增这两个端点**不需要**动白名单或 rewrites（但要记得别把路径挪到别的前缀下）。
 *
 * <p>为什么放在服务端而不是地图页里调 JS API 插件，见 {@link MapPlaceService} 的类注释
 * （高德 JS 插件只认「Web端(JS API)」Key，本项目那把是「Web 服务」类型 ⇒ 一搜就
 * {@code USERKEY_PLAT_NOMATCH}）。前端拿到业务负码时会退回地图页内的 JS 搜索。
 */
@Slf4j
@RestController
@RequestMapping("/admin/api/map")
public class AdminMapController {

    @Autowired
    MapPlaceService mapPlaceService;

    /**
     * 地点搜索。
     *
     * @param keyword 关键词（必填）
     * @param city    可选，限定城市
     * @return code=200 + 地点数组（空数组 = 确实没搜到，不是失败）；
     *         Key 没配 / 没有对应平台权限 / 网络失败时返回业务负码，msg 里写明该改哪儿
     */
    @GetMapping("/search")
    public ResEntity<List<MapPlaceDto>> search(
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String city) {
        if (keyword == null || keyword.isBlank()) {
            return RGenerator.resFail("请先输入要搜索的地点");
        }
        // 关键字过长一律截断：地图服务对超长 keywords 会直接报参数错误，不如先夹紧
        String safeKeyword = keyword.trim();
        if (safeKeyword.length() > 50) safeKeyword = safeKeyword.substring(0, 50);
        try {
            return RGenerator.resSuccess(mapPlaceService.search(safeKeyword, city));
        } catch (IllegalStateException e) {
            return RGenerator.resFail(e.getMessage());
        }
    }

    /**
     * 逆地理编码：坐标 → 地点名 + 地址（「取当前地点名」按钮）。
     *
     * <p>坐标系跟着 {@code map.provider}：高德按 GCJ-02、百度按 BD-09 解释，调用方传地图上的
     * 原始坐标即可，不用先换算。
     */
    @GetMapping("/regeo")
    public ResEntity<MapPlaceDto> regeo(
            @RequestParam(required = false) Double lng,
            @RequestParam(required = false) Double lat) {
        if (lng == null || lat == null || !isFinite(lng) || !isFinite(lat) || (lng == 0 && lat == 0)) {
            return RGenerator.resFail("还没拿到有效坐标：先在地图上点一下或拖动标记");
        }
        try {
            return RGenerator.resSuccess(mapPlaceService.regeo(lng, lat));
        } catch (IllegalStateException e) {
            return RGenerator.resFail(e.getMessage());
        }
    }

    private static boolean isFinite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }
}
