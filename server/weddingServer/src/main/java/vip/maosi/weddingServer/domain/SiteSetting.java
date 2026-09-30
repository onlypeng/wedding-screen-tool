package vip.maosi.weddingServer.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.io.Serializable;
import java.util.Date;

/**
 * 站点设置的「后台覆盖值」（移植自主仓库，结构一致）。
 *
 * <p>存在这里的东西，语义是「管理台改过、要盖住 yaml 默认值的那部分配置」。
 * 读取时由 {@code SiteSettingService} 深合并后下发，yaml 依然是完整的默认值来源，
 * 数据库里只留增量；「恢复默认」只需删掉对应行。
 *
 * <p>值统一是 JSON 字符串，目前用两个 key：
 * {@code public}（公开配置覆盖值，由 {@code SiteSettingService} 管理）与
 * {@code runtime}（运行时状态，由 {@code SiteRuntimeState} 管理）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@AllArgsConstructor
@NoArgsConstructor
@TableName(value = "site_setting")
public class SiteSetting implements Serializable {

    /** 设置项标识：public=配置覆盖值，runtime=运行时状态 */
    @TableId(value = "setting_key", type = IdType.INPUT)
    private String settingKey;

    /** JSON 字符串 */
    @TableField(value = "setting_value")
    private String settingValue;

    @TableField(value = "update_date")
    private Date updateDate;

    private static final long serialVersionUID = 1L;
}
