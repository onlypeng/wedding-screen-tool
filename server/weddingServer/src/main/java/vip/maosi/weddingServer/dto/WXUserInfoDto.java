package vip.maosi.weddingServer.dto;

import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 用户资料采集入参。
 *
 * <p><b>两个字段都可省略</b>：微信的「头像昵称填写能力」是分开的两步（先选头像、再填昵称），
 * 小程序会分两次提交。若都必填，只改昵称的那次会被后端拒掉，表现为「改了没保存」。
 * 「两者都省」才是非法（等于没改任何东西），由 {@code WXService#login} 判定。
 *
 * <p>头像现在是先经 {@code POST /wx/avatar} 上传拿到 {@code /image/raw/{id}}，
 * 再把地址填进来；早期的外链头像地址仍然是合法值（历史数据不受影响）。
 */
@Data
public class WXUserInfoDto {
    /** 头像直链（{@code /image/raw/{id}} 或外链）；留空表示本次不改头像 */
    @Size(max = 5000, message = "头像地址过长")
    private String avatarUrl;
    /** 昵称；留空表示本次不改昵称 */
    @Size(max = 255, message = "昵称最长 255 字")
    private String nickName;
    private String gender;
    private String province;
    private String country;
    private String city;
}
