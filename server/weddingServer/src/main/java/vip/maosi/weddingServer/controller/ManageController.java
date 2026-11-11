package vip.maosi.weddingServer.controller;

import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.LoginVo;
import vip.maosi.weddingServer.dto.ManageLoginPayload;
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
 * <p>login 校验管理密码后签发 ADMIN Token（POST body 传密码，不走 URL query）；
 * isget 本身不判断调用者身份，由 {@code JwtAuthFilter} 强制要求 ADMIN Token。
 * openid 参数为被操作的中奖人业务标识。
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
     * <p><b>POST + body，不是 GET + query</b>：查询串里的口令会落进 access log、
     * 浏览器历史与代理日志（同类产品普遍 POST 的理由）。路径不变，白名单登记不变。
     *
     * <p>密码取值顺序（Q10 兼容读取）：{@code site.admin.password}（yaml 占位符链已含
     * {@code ${SITE_ADMIN_PASSWORD:${admin-password:}}}，环境变量优先）→ 旧顶层键
     * {@code admin-password}。两处都为空时一律拒绝登录。
     *
     * @param payload 请求体 {@code {pwd}}（空密码返回业务码 -3）
     * @return data = {token, role:"ADMIN", expiresIn:7200}
     */
    @PostMapping("/login")
    public ResEntity<LoginVo> login(@RequestBody ManageLoginPayload payload) {
        String pwd = payload == null ? null : payload.getPwd();
        // 空密码显式判据（业务码，不走 Bean Validation）：本项目的错误统一
        // 走 {code,msg} 信封，前端一套判断逻辑通吃
        if (pwd == null || pwd.isBlank()) {
            return RGenerator.resCustom(-3, "密码不能为空");
        }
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
