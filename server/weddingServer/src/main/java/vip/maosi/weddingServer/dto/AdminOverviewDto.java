package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 管理台概览指标（形状照主仓库：已核销字段名为 gotCount）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class AdminOverviewDto {
    private long activityCount;
    private long joinCount;
    private long winCount;
    /** 已核销（已领取）的中奖记录数 */
    private long gotCount;
    private long bulletCount;
    private long imageCount;
    private long userCount;
    private long bannedUserCount;
}
