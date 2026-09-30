package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.Date;

/**
 * 管理台中奖名单条目。与面向 C 端的 {@link ActivityWinUser} 分开：
 * 管理端需要中奖记录 id 才能做「标记已领取 / 撤销」操作（形状照主仓库）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class WinnerAdminDto {
    /** activity_win.id，操作时用它定位 */
    private Integer id;
    private Integer userId;
    private String userName;
    private String openid;
    private String avatarUrl;
    private Integer prizeId;
    private String prizeName;
    private Date date;
    private Boolean isGet;
}
