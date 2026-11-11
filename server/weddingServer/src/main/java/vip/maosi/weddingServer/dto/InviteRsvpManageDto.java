package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 管理台回执行（出参）。
 *
 * <p>时间用毫秒时间戳而不是 {@code Date}：Date 经 Jackson 出去是 ISO 字符串，
 * 前端各页格式化逻辑不一（弹幕页按 ts 解析、中奖页按字符串解析），
 * 回执列表统一用时间戳，前端一处格式化即可。
 */
@Data
@Accessors(chain = true)
public class InviteRsvpManageDto {
    private Integer id;
    /** 称呼（宾客自己填，可能为空） */
    private String name;
    /** yes / unsure / no */
    private String attend;
    /** 出席人数 */
    private Integer count;
    /** 祝福/备注 */
    private String note;
    /** 首次提交时间（毫秒） */
    private Long createTime;
    /** 最近修改时间（毫秒） */
    private Long updateTime;
}
