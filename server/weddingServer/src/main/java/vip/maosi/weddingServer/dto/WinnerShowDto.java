package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 推给大屏展示的中奖条目。
 *
 * <p>刻意不复用 {@link WinnerAdminDto}：那个带 openid 与中奖记录 id，
 * 是管理端操作所需的字段。大屏是当众展示的，只该拿到「谁、中了什么、长什么样」。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class WinnerShowDto {
    private String userName;
    private String prizeName;
    /** 头像地址；用户没上传过头像时为 null，大屏用首字/占位圈兜底 */
    private String avatarUrl;
}
