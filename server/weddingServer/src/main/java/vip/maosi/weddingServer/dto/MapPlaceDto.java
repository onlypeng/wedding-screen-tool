package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 地图地点（搜索结果 / 逆地理结果），管理台选点用。
 *
 * <p>坐标的**坐标系跟着 {@code map.provider} 走**：高德（amap）吐 GCJ-02、百度（baidu）吐 BD-09。
 * 两套差几百米，所以这里不换算、原样返回，由前端按 provider 决定怎么用（与
 * {@link PublicConfigDto.MapConfig} 同一口径）。
 */
@Data
@Accessors(chain = true)
public class MapPlaceDto {

    /** 地点名（poi / aoi 名） */
    private String name;

    /** 详细地址（行政区划拼出来的可读地址） */
    private String address;

    private Double lng;

    private Double lat;
}
