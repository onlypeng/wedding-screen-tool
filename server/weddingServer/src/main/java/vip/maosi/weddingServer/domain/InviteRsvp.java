package vip.maosi.weddingServer.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import jakarta.validation.constraints.Size;
import java.io.Serializable;
import java.util.Date;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.experimental.Accessors;

/**
 * 宾客出席回执（RSVP）—— 邀请函 H5 的 `invite-forms.js` 提交，docs/05 N6 曾列为
 * 「不移植」，本轮补全（管理台要看名单，宾客端表单才有意义）。
 *
 * <p><b>身份模型</b>：宾客免注册，浏览器 localStorage 自生成匿名标识
 * （请求头 {@code X-Guest-Key}），{@code guest_key} 建唯一约束 ——
 * 一人一条，重复提交是覆盖更新（保留首次 {@code create_date}），
 * 这样「修改回执」才不会把一个人刷成两行。
 */
@Data
@AllArgsConstructor
@NoArgsConstructor
@Accessors(chain = true)
@TableName(value = "invite_rsvp")
public class InviteRsvp implements Serializable {

    @TableId(value = "id", type = IdType.AUTO)
    private Integer id;

    /** 宾客匿名标识（8~64 位 [A-Za-z0-9_-]，与前端 guestKey() 生成规则一致） */
    @TableField("guest_key")
    @Size(max = 64, message = "身份标识最长 64 位")
    private String guestKey;

    /** 称呼（宾客自己填，可空） */
    @TableField("name")
    @Size(max = 50, message = "称呼最长 50 字")
    private String name;

    /** 出席意向：yes 如约出席 / unsure 需要考虑 / no 遗憾错过 */
    @TableField("attend")
    @Size(max = 16, message = "出席意向取值不合法")
    private String attend;

    /** 出席人数（1~20；no 时忽略） */
    @TableField("count")
    private Integer count;

    /** 祝福/备注（选填，≤200 字） */
    @TableField("note")
    @Size(max = 200, message = "祝福最长 200 字")
    private String note;

    @TableField("create_date")
    private Date createDate;

    @TableField("update_date")
    private Date updateDate;

    /** 出席意向三态（与前端 ATTEND_LABEL 对齐；写库前必须夹到这三个值里） */
    public static final String ATTEND_YES = "yes";
    public static final String ATTEND_UNSURE = "unsure";
    public static final String ATTEND_NO = "no";
}
