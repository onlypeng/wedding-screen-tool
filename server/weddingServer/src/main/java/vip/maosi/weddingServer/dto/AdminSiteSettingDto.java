package vip.maosi.weddingServer.dto;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 管理台「站点设置」页需要的完整信息（形状照主仓库）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class AdminSiteSettingDto {

    /** 当前生效配置：yaml 默认值与后台覆盖值合并后的结果 */
    private PublicConfigDto config;

    /** 后台改过的部分（JSON，敏感项已抹除）；从未改过为 null */
    private JsonNode override;

    /** 是否有过后台改动 */
    private boolean customized;
}
