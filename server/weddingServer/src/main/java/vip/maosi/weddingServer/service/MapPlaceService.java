package vip.maosi.weddingServer.service;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.dto.MapPlaceDto;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.http.HttpClient;
import vip.maosi.weddingServer.util.JsonUtils;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 地图「地点搜索 / 逆地理编码」——**在服务端用 REST 接口做**（管理台选点用）。
 *
 * <h3>为什么不在地图页里用 JS API 的搜索插件（2026-11-08 修「地点搜索不能用」）</h3>
 * 高德把 Key 按**服务平台**分类型：JS API 的 {@code AMap.AutoComplete / PlaceSearch} 只认
 * 「Web端(JS API)」Key，其它类型的 Key 会直接回 {@code USERKEY_PLAT_NOMATCH}（实测本项目
 * 配置的 {@code map.amapKey} 就是「Web 服务」类型：地图能渲染、插件一搜就 error）。
 * 但同一把 Key 走 REST（{@code restapi.amap.com/v3/…}）是通的 —— 因为那正是它该用的地方。
 *
 * <p>于是搜索/逆地理统一放服务端：① 不受浏览器的 Key 平台限制；② Key 不需要出现在
 * 浏览器里（地图 iframe 里那份是渲染必需的，无法避免，但服务类调用没必要再多暴露一次）；
 * ③ 两家（高德 / 百度）的差异收敛在一个文件里，前端只认 {@code /admin/api/map/**}。
 *
 * <p><b>百度的坑不一样</b>：它的「浏览器端」AK 调 REST 会回 {@code status=240 APP 服务被禁用}
 * （AK 没有「服务端」权限）。所以前端还留着「服务端失败就退回地图页内 JS 搜索」的兜底，
 * 两类 Key 都能用 —— 服务端先试，能通就用它（快、且 Key 不额外暴露），不通就退回原来的路。
 *
 * <p>坐标系不换算：高德吐 GCJ-02、百度吐 BD-09，与 {@code map.provider} 一致，原样返回。
 */
@Slf4j
@Service
public class MapPlaceService {

    /** 搜索结果条数上限（面板高度只放得下这么多，再多也是滚） */
    private static final int PAGE_SIZE = 8;

    private static final String AMAP_PLACE_TEXT = "https://restapi.amap.com/v3/place/text";
    private static final String AMAP_REGEO = "https://restapi.amap.com/v3/geocode/regeo";
    private static final String BAIDU_PLACE_SEARCH = "https://api.map.baidu.com/place/v2/search";
    private static final String BAIDU_REGEO = "https://api.map.baidu.com/reverse_geocoding/v3/";

    @Autowired
    SitePublicConfigService sitePublicConfigService;

    /**
     * 按关键词搜地点。
     *
     * @param keyword 用户输入（「杭州 西湖」这种带城市前缀的写法两家都能处理）
     * @param city    可选，限定城市（没填就全国搜）
     * @return 命中的地点（可能为空数组 = 确实没搜到）
     * @throws IllegalStateException Key 没配 / 没有对应平台的权限 / 网络失败 —— 都由 Controller 转成业务负码
     */
    public List<MapPlaceDto> search(String keyword, String city) {
        val map = currentMap();
        return isAmap(map)
                ? amapSearch(map.getAmapKey(), keyword, city)
                : baiduSearch(map.getAk(), keyword, city);
    }

    /**
     * 逆地理编码：坐标 → 地点名 + 可读地址（「取当前地点名」按钮用）。
     *
     * @throws IllegalStateException 同 {@link #search}
     */
    public MapPlaceDto regeo(double lng, double lat) {
        val map = currentMap();
        return isAmap(map)
                ? amapRegeo(map.getAmapKey(), lng, lat)
                : baiduRegeo(map.getAk(), lng, lat);
    }

    /** 当前生效的地图配置（**必须读 effective()**：覆盖值只在合并后的 DTO 里，不回写 yaml） */
    private PublicConfigDto.MapConfig currentMap() {
        val map = sitePublicConfigService.effective().getMap();
        if (map == null) throw new IllegalStateException("还没有地图配置（map.provider）");
        return map;
    }

    private static boolean isAmap(PublicConfigDto.MapConfig map) {
        return map.getProvider() != null && "amap".equalsIgnoreCase(map.getProvider().trim());
    }

    // ==================================================================
    // 高德
    // ==================================================================

    private List<MapPlaceDto> amapSearch(String key, String keyword, String city) {
        requireKey(key, "map.amapKey", "高德 Web 服务 Key");
        val params = new LinkedHashMap<String, Object>();
        params.put("key", key.trim());
        params.put("keywords", keyword);
        // city 留空 = 全国；填了就顺带 citylimit=true，否则同名的外地地点会排前面
        val trimmedCity = city == null ? "" : city.trim();
        params.put("city", trimmedCity);
        params.put("citylimit", trimmedCity.isEmpty() ? "false" : "true");
        params.put("offset", PAGE_SIZE);
        params.put("page", 1);
        params.put("extensions", "base");

        val root = fetch(AMAP_PLACE_TEXT, params, "高德");
        if (!"1".equals(root.path("status").asText())) {
            throw new IllegalStateException("高德地点搜索失败：" + amapInfo(root));
        }
        val list = new ArrayList<MapPlaceDto>();
        for (JsonNode poi : root.path("pois")) {
            val location = splitLocation(poi.path("location").asText(""));
            if (location == null) continue;
            list.add(new MapPlaceDto()
                    .setName(poi.path("name").asText(""))
                    .setAddress(amapAddress(poi))
                    .setLng(location[0])
                    .setLat(location[1]));
        }
        return list;
    }

    private MapPlaceDto amapRegeo(String key, double lng, double lat) {
        requireKey(key, "map.amapKey", "高德 Web 服务 Key");
        val params = new LinkedHashMap<String, Object>();
        params.put("key", key.trim());
        params.put("location", lng + "," + lat);
        /*
         * 必须 extensions=all。
         * base 只回 formatted_address + addressComponent，**没有 aois / pois** ——
         * 于是「地点名」只能拿地址去猜，实测猜出来是「浙江」（浙江省杭州市…按省名切第一段），
         * 填进邀请函地点名里等于没说。all 才有 aoi（小区 / 园区 / 景点）和周围 poi。
         */
        params.put("extensions", "all");
        params.put("radius", 1000);
        val root = fetch(AMAP_REGEO, params, "高德");
        if (!"1".equals(root.path("status").asText())) {
            throw new IllegalStateException("高德逆地理编码失败：" + amapInfo(root));
        }
        val regeocode = root.path("regeocode");
        val address = regeocode.path("formatted_address").asText("");
        // 地点名按「离得最近、最像地名」的顺序取：aoi（小区/园区/景点）→ 建筑名 → 周围 poi
        String name = firstArrayName(regeocode.path("aois"));
        if (name.isEmpty()) {
            name = regeocode.path("addressComponent").path("building").path("name").asText("").trim();
        }
        if (name.isEmpty()) name = firstArrayName(regeocode.path("pois"));
        return new MapPlaceDto().setName(name).setAddress(address).setLng(lng).setLat(lat);
    }

    /** 高德的 address 字段在「没有门牌」时是一个空数组，asText("") 对数组节点会返回默认值 */
    private static String amapAddress(JsonNode poi) {
        val address = poi.path("address").asText("").trim();
        if (!address.isEmpty()) return address;
        return poi.path("pname").asText("") + poi.path("cityname").asText("")
                + poi.path("adname").asText("");
    }

    private static String firstArrayName(JsonNode array) {
        if (array.isArray() && array.size() > 0) return array.get(0).path("name").asText("").trim();
        return "";
    }

    private static String amapInfo(JsonNode root) {
        val info = root.path("info").asText("");
        val code = root.path("infocode").asText("");
        val hint = "USERKEY_PLAT_NOMATCH".equalsIgnoreCase(info)
                ? "（这把 Key 不是「Web 服务」类型：高德控制台里 Key 的服务平台要包含「Web服务」，"
                + "或另建一把「Web服务」Key 填到地图配置里）"
                : "";
        return (info.isEmpty() ? "未知原因" : info) + (code.isEmpty() ? "" : " / " + code) + hint;
    }

    // ==================================================================
    // 百度
    // ==================================================================

    private List<MapPlaceDto> baiduSearch(String ak, String keyword, String city) {
        requireKey(ak, "map.ak", "百度地图 AK");
        val params = new LinkedHashMap<String, Object>();
        params.put("ak", ak.trim());
        params.put("query", keyword);
        params.put("region", city == null || city.isBlank() ? "全国" : city.trim());
        params.put("city_limit", city == null || city.isBlank() ? "false" : "true");
        params.put("output", "json");
        params.put("scope", 2);
        params.put("page_size", PAGE_SIZE);
        params.put("page_num", 0);

        val root = fetch(BAIDU_PLACE_SEARCH, params, "百度");
        // 百度用 status=0 表示成功（与高德相反，别照抄）
        if (root.path("status").asInt(-1) != 0) {
            throw new IllegalStateException("百度地点搜索失败：" + baiduInfo(root));
        }
        val list = new ArrayList<MapPlaceDto>();
        for (JsonNode item : root.path("results")) {
            val location = item.path("location");
            if (location.isMissingNode() || location.isNull()) continue;
            list.add(new MapPlaceDto()
                    .setName(item.path("name").asText(""))
                    .setAddress(item.path("address").asText(""))
                    .setLng(location.path("lng").asDouble())
                    .setLat(location.path("lat").asDouble()));
        }
        return list;
    }

    private MapPlaceDto baiduRegeo(String ak, double lng, double lat) {
        requireKey(ak, "map.ak", "百度地图 AK");
        val params = new LinkedHashMap<String, Object>();
        params.put("ak", ak.trim());
        // ★ 百度逆地理是 **lat,lng** 顺序（place 搜索返回的是对象，没有这个坑）
        params.put("location", lat + "," + lng);
        params.put("output", "json");
        params.put("coordtype", "bd09ll");
        val root = fetch(BAIDU_REGEO, params, "百度");
        if (root.path("status").asInt(-1) != 0) {
            throw new IllegalStateException("百度逆地理编码失败：" + baiduInfo(root));
        }
        val result = root.path("result");
        val address = result.path("formatted_address").asText("");
        String name = firstArrayName(result.path("pois"));
        if (name.isEmpty()) name = result.path("sematic_description").asText("");
        return new MapPlaceDto().setName(name).setAddress(address).setLng(lng).setLat(lat);
    }

    private static String baiduInfo(JsonNode root) {
        val message = root.path("message").asText("");
        val status = root.path("status").asText("");
        val code = status.isEmpty() ? "" : " / status=" + status;
        val hint = "240".equals(status)
                ? "（这个 AK 没有「服务端」权限：百度控制台里该应用的「服务端」要勾上，"
                + "或另建一把服务端 AK 填到地图配置里）"
                : "";
        return (message.isEmpty() ? "未知原因" : message) + code + hint;
    }

    // ==================================================================
    // 公共
    // ==================================================================

    /** Key 没配 / 还是模板占位值 ⇒ 直接给出「该填哪儿」，别让它变成一句看不懂的鉴权错误 */
    private static void requireKey(String key, String configKey, String label) {
        if (!SitePublicConfigService.isRealSecret(key)) {
            throw new IllegalStateException("还没配置" + label + "（" + configKey + "），填好后才能搜索地点");
        }
    }

    /** 「120.0876,30.1345」→ [lng, lat]；格式不对返回 null（宁可少一条，也不写进 0,0） */
    private static double[] splitLocation(String raw) {
        if (raw == null) return null;
        val parts = raw.split(",");
        if (parts.length != 2) return null;
        try {
            double lng = Double.parseDouble(parts[0].trim());
            double lat = Double.parseDouble(parts[1].trim());
            if (!isFinite(lng) || !isFinite(lat)) return null;
            if (lng == 0 && lat == 0) return null;
            return new double[]{lng, lat};
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static boolean isFinite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /**
     * 发一次 GET 并解析成 JSON 树。
     *
     * <p>只打**路径**不打完整 URL：URL 里带着 Key。
     */
    private JsonNode fetch(String url, Map<String, Object> params, String label) {
        try {
            val body = HttpClient.get().get(url, params);
            if (body == null || body.isBlank()) {
                throw new IllegalStateException(label + "接口没有返回内容（网络不通或被拒绝）");
            }
            val node = JsonUtils.readTree(body);
            if (node == null) throw new IllegalStateException(label + "接口返回了无法解析的内容");
            return node;
        } catch (IOException e) {
            log.warn("[地图] {}请求异常：{}", label, e.toString());
            throw new IllegalStateException(label + "请求失败：" + e.getMessage());
        }
    }
}
