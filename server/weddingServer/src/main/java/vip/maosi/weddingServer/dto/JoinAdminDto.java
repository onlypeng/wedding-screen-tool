package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.Date;

/**
 * 活动参与名单条目（形状照主仓库）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class JoinAdminDto {
    /** activity_join.id */
    private Integer id;
    private Integer activityId;
    private String activityName;
    private Integer userId;
    private String userName;
    private String avatarUrl;
    /** 是否已经中奖——现场核对时一眼能看出谁还没被抽到 */
    private Boolean isWin;
    private Date date;
}
