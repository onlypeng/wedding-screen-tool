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

    // ---- 2026-11-11 补充：婚礼现场更关心的几个口径 ----

    /** 出席回执总条数（邀请函 H5 提交，一人一条） */
    private long rsvpTotal;
    /** 确认出席的人数合计（回执里 attend=yes 的 count 之和，订酒席看这个） */
    private long rsvpPeople;
    /** 照片墙在轮的数（image.screen_enabled = true） */
    private long screenImageCount;
    /** 曲库音乐数 */
    private long musicCount;
    /** 视频库条数 */
    private long videoCount;
    /** 奖品总数（所有活动的奖品条目之和） */
    private long prizeCount;
}
