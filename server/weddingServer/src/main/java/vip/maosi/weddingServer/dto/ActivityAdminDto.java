package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.Date;

/**
 * 管理台用的活动视图：在活动本体之外附带几个统计值，
 * 省得前端为每个活动再各发一次请求（形状照主仓库）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class ActivityAdminDto {
    private Integer id;
    private String activityName;
    private String code;
    private Date activityEndDate;
    private Integer winNum;
    private String activityDesc;

    private long prizeCount;
    private long joinCount;
    private long winCount;
    /** 是否已经开奖 */
    private boolean drawn;
}
