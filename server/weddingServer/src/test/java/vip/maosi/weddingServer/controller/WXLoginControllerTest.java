package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.controller.wx.WXLoginController;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.service.wx.WXService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link WXLoginController} 契约测试（MockMvc + Mock Service + 真实 JwtAuthFilter）。
 *
 * @author Alex（工程师）
 */
class WXLoginControllerTest {

    private MockMvc mockMvc;

    private WXService wxService;

    /**
     * 凭证判定默认是「已配置真值」—— silentLogin 失败的常规用例要拿到
     * `code=-1 / 静默登录失败，请重试`，不能被「未配置密钥」那支抢走。
     */
    private SitePublicConfigService sitePublicConfigService;

    @BeforeEach
    void setUp() {
        wxService = Mockito.mock(WXService.class);
        UserService userService = Mockito.mock(UserService.class);
        sitePublicConfigService = Mockito.mock(SitePublicConfigService.class);
        when(sitePublicConfigService.isMiniProgramConfigured()).thenReturn(true);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtTokenService jwtTokenService = new JwtTokenService(jwtProp);

        WXLoginController controller = new WXLoginController();
        ReflectionTestUtils.setField(controller, "wxService", wxService);
        ReflectionTestUtils.setField(controller, "userService", userService);
        ReflectionTestUtils.setField(controller, "jwtTokenService", jwtTokenService);
        ReflectionTestUtils.setField(controller, "jwtProp", jwtProp);
        ReflectionTestUtils.setField(controller, "sitePublicConfigService", sitePublicConfigService);

        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, jwtTokenService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    @Test
    @DisplayName("silentLogin 成功 → data 含 token/openid/role/expiresIn")
    void silentLogin_success_shouldReturnToken() throws Exception {
        User user = new User().setId(9).setOpenid("openid-1");
        when(wxService.silentLogin("code1")).thenReturn("openid-1");
        when(wxService.getUser("openid-1")).thenReturn(user);

        mockMvc.perform(get("/wx/silentLogin").param("code", "code1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.msg").value("静默登录成功"))
                .andExpect(jsonPath("$.data.token").isNotEmpty())
                .andExpect(jsonPath("$.data.openid").value("openid-1"))
                .andExpect(jsonPath("$.data.role").value("USER"))
                .andExpect(jsonPath("$.data.expiresIn").value(604800));
    }

    @Test
    @DisplayName("silentLogin 失败 → code = -1")
    void silentLogin_failure_shouldReturnMinus1() throws Exception {
        when(wxService.silentLogin("bad")).thenReturn(null);

        mockMvc.perform(get("/wx/silentLogin").param("code", "bad"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("静默登录失败，请重试"));
    }

    @Test
    @DisplayName("silentLogin 失败 + 服务端没配小程序密钥 → 明说是配置问题，不再伪装成重试")
    void silentLogin_failure_withoutCredentials_shouldBlameConfig() throws Exception {
        when(wxService.silentLogin("bad")).thenReturn(null);
        when(sitePublicConfigService.isMiniProgramConfigured()).thenReturn(false);

        mockMvc.perform(get("/wx/silentLogin").param("code", "bad"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-2))
                .andExpect(jsonPath("$.msg").value("服务端未配置小程序 AppID/AppSecret，无法登录"));
    }

    @Test
    @DisplayName("getUserInfo 带 USER Token → 返回 User")
    void getUserInfo_success_shouldReturnUser() throws Exception {
        String token = TestSecurityHelper.userToken("openid-1", 9);
        User user = new User().setId(9).setOpenid("openid-1").setNickName("张三");
        when(wxService.getUser("openid-1")).thenReturn(user);

        mockMvc.perform(get("/wx/getUserInfo")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.openid").value("openid-1"))
                .andExpect(jsonPath("$.data.nickName").value("张三"));
    }

    @Test
    @DisplayName("getUserInfo 无 Token → HTTP 401")
    void getUserInfo_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(get("/wx/getUserInfo"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }

    @Test
    @DisplayName("login 带 USER Token → 返回新的 USER Token")
    void login_success_shouldReturnToken() throws Exception {
        String token = TestSecurityHelper.userToken("openid-1", 9);
        when(wxService.login(eq("openid-1"), any())).thenReturn(true);

        String body = "{\"avatarUrl\":\"http://a\",\"nickName\":\"张三\",\"gender\":\"1\"}";
        mockMvc.perform(post("/wx/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.msg").value("登录成功"))
                .andExpect(jsonPath("$.data.token").isNotEmpty())
                .andExpect(jsonPath("$.data.role").value("USER"))
                .andExpect(jsonPath("$.data.expiresIn").value(604800));
    }

    @Test
    @DisplayName("login 无 Token → HTTP 401")
    void login_noToken_shouldReturn401() throws Exception {
        String body = "{\"avatarUrl\":\"http://a\",\"nickName\":\"张三\"}";
        mockMvc.perform(post("/wx/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }
}
