package vip.maosi.weddingServer.controller.wx;

import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.LoginVo;
import vip.maosi.weddingServer.dto.WXUserInfoDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.service.wx.WXService;

/**
 * 微信登录相关接口。
 *
 * <p>silentLogin 校验微信 code 后签发 USER Token；login/getUserInfo 的身份一律
 * 从 JWT（{@link AuthContext}）解析，不再依赖 openid 请求头。
 */
@RestController
@Validated
@RequestMapping("/wx")
public class WXLoginController {

    @Autowired
    WXService wxService;
    @Autowired
    UserService userService;
    @Autowired
    JwtTokenService jwtTokenService;
    @Autowired
    JwtProp jwtProp;

    /**
     * 静默登录：校验 code 换取 openid，并签发 USER Token。
     *
     * @param code 微信登录 code
     * @return data = {token, openid, role:"USER", expiresIn:604800}
     */
    @GetMapping("/silentLogin")
    public ResEntity<LoginVo> silentLogin(@RequestParam String code) {
        val openid = wxService.silentLogin(code);
        if (StringUtils.isNotEmpty(openid)) {
            val user = wxService.getUser(openid);
            val uid = user == null ? null : user.getId();
            val token = jwtTokenService.signUser(openid, uid);
            val loginVo = new LoginVo()
                    .setToken(token)
                    .setOpenid(openid)
                    .setRole(JwtTokenService.ROLE_USER)
                    .setExpiresIn(jwtProp.getUserExpire());
            return RGenerator.resSuccess("静默登录成功", loginVo);
        }
        return RGenerator.resCustom(-1, "静默登录失败，请重试");
    }

    /**
     * 获取头像昵称（身份取自 JWT），成功后重新签发 USER Token。
     *
     * @param userInfo 用户信息
     * @return data = {token, openid, role:"USER", expiresIn:604800}
     */
    @PostMapping("/login")
    public ResEntity<LoginVo> login(@RequestBody @Validated WXUserInfoDto userInfo) {
        val openid = AuthContext.getOpenid();
        val uid = AuthContext.getUid();
        val login = wxService.login(openid, userInfo);
        if (login) {
            val token = jwtTokenService.signUser(openid, uid);
            val loginVo = new LoginVo()
                    .setToken(token)
                    .setOpenid(openid)
                    .setRole(JwtTokenService.ROLE_USER)
                    .setExpiresIn(jwtProp.getUserExpire());
            return RGenerator.resSuccess("登录成功", loginVo);
        }
        return RGenerator.resCustom(-1, "登录失败,请重试");
    }


    /**
     * 加载头像昵称（身份取自 JWT）
     *
     * @return data = User
     */
    @GetMapping("/getUserInfo")
    public ResEntity<User> getUserInfo() {
        val openid = AuthContext.getOpenid();
        val user = wxService.getUser(openid);
        if (user != null) {
            return RGenerator.resSuccess(user);
        }
        return RGenerator.resCustom(-1, "获取失败,请重试");
    }
}
