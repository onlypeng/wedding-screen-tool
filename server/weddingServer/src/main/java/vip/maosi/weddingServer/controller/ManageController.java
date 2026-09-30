package vip.maosi.weddingServer.controller;

import jakarta.validation.constraints.NotBlank;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.LoginVo;
import vip.maosi.weddingServer.meta.AdminPasswordConfigProp;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.ActivityWinService;

/**
 * 管理端接口。
 *
 * <p>login 校验管理密码后签发 ADMIN Token；isget 本身不判断调用者身份，
 * 由 {@code JwtAuthFilter} 强制要求 ADMIN Token。openid 参数为被操作的中奖人业务标识。
 */
@Validated
@RestController
@RequestMapping("/manage")
public class ManageController {

    @Autowired
    AdminPasswordConfigProp adminPasswordConfigProp;

    @Autowired
    ActivityWinService activityWinService;

    @Autowired
    JwtTokenService jwtTokenService;

    @Autowired
    JwtProp jwtProp;

    /** 管理密码与弹幕开关的「site:」新配置（Q10：admin-password 并入 site.admin.password） */
    @Autowired
    SiteConfigProp siteConfigProp;

    /** 弹幕运行时开关：/manage/setting 的数据源（docs/06 §4.7） */
    @Autowired
    SiteRuntimeState siteRuntimeState;

    /**
     * 管理端登录：校验密码并签发 ADMIN Token。
     *
     * <p>密码取值顺序（Q10 兼容读取）：{@code site.admin.password}（yaml 占位符链已含
     * {@code ${SITE_ADMIN_PASSWORD:${admin-password:}}}，环境变量优先）→ 旧顶层键
     * {@code admin-password}。两处都为空时一律拒绝登录。
     *
     * @param pwd 管理密码
     * @return data = {token, role:"ADMIN", expiresIn:7200}
     */
    @GetMapping("/login")
    public ResEntity<LoginVo> login(@RequestParam @NotBlank(message = "密码不能为空") String pwd) {
        String configured = siteConfigProp.getAdmin().getPassword();
        if (configured == null || configured.isBlank()) {
            configured = adminPasswordConfigProp.getAdminPassword();
        }
        // 服务端压根没配管理密码时，一律拒绝：空密码会让 "".equals("") 成立，
        // 等于谁都能进管理台。
        if (configured == null || configured.isBlank()) {
            return RGenerator.resCustom(-3, "服务端还没有配置管理密码，请设置环境变量 SITE_ADMIN_PASSWORD 后重启");
        }
        if (configured.equals(pwd)) {
            val token = jwtTokenService.signAdmin();
            val loginVo = new LoginVo()
                    .setToken(token)
                    .setRole(JwtTokenService.ROLE_ADMIN)
                    .setExpiresIn(jwtProp.getAdminExpire());
            return RGenerator.resSuccess("登录成功", loginVo);
        } else {
            return RGenerator.resCustom(-3, "密码错误");
        }
    }

    /**
     * 弹幕总开关（白名单接口）。响应形状 {@code data:boolean} 不变（回归红线），
     * 数据源改为运行时状态：现场经大屏控制台切换后，小程序端立刻感知，
     * 无需重启。
     */
    @GetMapping("/setting")
    public ResEntity<Boolean> setting() {
        return RGenerator.resSuccess(siteRuntimeState.isBulletEnabled());
    }

    @GetMapping("/isget")
    public ResEntity<Boolean> isGetByOpenid(@RequestParam String openid, @RequestParam Boolean state) {
        boolean getByOpenid = activityWinService.isGetByOpenid(openid, state);
        if (getByOpenid) return RGenerator.resSuccess(getByOpenid);
        else
            return RGenerator.resCustom(-1, "设置失败");
    }
}
