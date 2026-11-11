package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 回执汇总（管理端卡片 + C 端汇总行共用）。
 *
 * <p>{@code confirmed} 而不是 {@code yes}：给前端的名词是「确认出席」，
 * 与 {@code attend='yes'}（如约出席）是同一回事，但列表页读 yes、
 * 汇总卡读 confirmed 会让人以为漏了一个维度。人数只算 confirmed。
 */
@Data
@Accessors(chain = true)
public class InviteRsvpStatVo {
    /** 回执总条数（一人一条，不限意向） */
    private int total;
    /** 如约出席组数 */
    private int confirmed;
    /** 需要考虑组数 */
    private int unsure;
    /** 遗憾错过组数 */
    private int absent;
    /** 预计到场总人数（仅统计如约出席） */
    private int people;
}
