package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.meta.AdminPasswordConfigProp;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.ActivityWinService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link ManageController} 契约测试（MockMvc + Mock Service + 真实 JwtAuthFilter）。
 *
 * @author Alex（工程师）
 */
class ManageControllerTest {

    private static final String ADMIN_PWD = "test-admin-pwd";

    private MockMvc mockMvc;

    private ActivityWinService activityWinService;

    /** P1：/manage/setting 的数据源（真实内存态实例，测试里可切换） */
    private vip.maosi.weddingServer.meta.SiteRuntimeState siteRuntimeState;

    /** P1：site 配置（密码取值优先级测试用） */
    private vip.maosi.weddingServer.meta.SiteConfigProp siteConfigProp;

    @BeforeEach
    void setUp() {
        activityWinService = Mockito.mock(ActivityWinService.class);
        AdminPasswordConfigProp adminPasswordConfigProp = new AdminPasswordConfigProp();
        ReflectionTestUtils.setField(adminPasswordConfigProp, "adminPassword", ADMIN_PWD);
        ReflectionTestUtils.setField(adminPasswordConfigProp, "sendBulletAble", true);

        // P1 新依赖：site 配置与弹幕运行态（standalone 下纯内存实例）
        siteConfigProp = new vip.maosi.weddingServer.meta.SiteConfigProp();
        siteRuntimeState = new vip.maosi.weddingServer.meta.SiteRuntimeState();

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtTokenService jwtTokenService = new JwtTokenService(jwtProp);

        ManageController controller = new ManageController();
        ReflectionTestUtils.setField(controller, "adminPasswordConfigProp", adminPasswordConfigProp);
        ReflectionTestUtils.setField(controller, "activityWinService", activityWinService);
        ReflectionTestUtils.setField(controller, "jwtTokenService", jwtTokenService);
        ReflectionTestUtils.setField(controller, "jwtProp", jwtProp);
        ReflectionTestUtils.setField(controller, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(controller, "siteRuntimeState", siteRuntimeState);

        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, jwtTokenService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new vip.maosi.weddingServer.error.GlobalErrorHandler())
                .addFilters(filter).build();
    }

    /**
     * POST /manage/login：密码走 JSON body。
     *
     * <p>GET 查询串传口令会落进 access log / 浏览器历史 / 代理日志，已废弃
     * （端点改成 POST 后 GET 直接 405，见 {@code login_getMethod_shouldReject}）。
     */
    private static MockHttpServletRequestBuilder loginPost(String pwd) {
        return post("/manage/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"pwd\":\"" + pwd + "\"}");
    }

    @Test
    @DisplayName("manage/login 密码正确 → 签发 ADMIN Token（含 token/role/expiresIn）")
    void login_success_shouldReturnAdminToken() throws Exception {
        mockMvc.perform(loginPost(ADMIN_PWD))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.msg").value("登录成功"))
                .andExpect(jsonPath("$.data.token").isNotEmpty())
                .andExpect(jsonPath("$.data.role").value("ADMIN"))
                .andExpect(jsonPath("$.data.expiresIn").value(7200));
    }

    @Test
    @DisplayName("manage/login 密码错误 → code = -3")
    void login_wrongPwd_shouldReturnMinus3() throws Exception {
        mockMvc.perform(loginPost("wrong"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-3))
                .andExpect(jsonPath("$.msg").value("密码错误"));
    }

    @Test
    @DisplayName("manage/isget 带 USER Token → HTTP 403")
    void isget_withUserToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(get("/manage/isget")
                        .param("openid", "openid-x")
                        .param("state", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(403));
    }

    @Test
    @DisplayName("manage/isget 带 ADMIN Token 且设置成功 → 200 data=true")
    void isget_withAdminToken_shouldReturnSuccess() throws Exception {
        String adminToken = TestSecurityHelper.adminToken();
        when(activityWinService.isGetByOpenid(eq("openid-x"), anyBoolean())).thenReturn(true);

        mockMvc.perform(get("/manage/isget")
                        .param("openid", "openid-x")
                        .param("state", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value(true));
    }

    @Test
    @DisplayName("manage/isget 设置失败 → code = -1")
    void isget_failure_shouldReturnMinus1() throws Exception {
        String adminToken = TestSecurityHelper.adminToken();
        when(activityWinService.isGetByOpenid(eq("openid-x"), anyBoolean())).thenReturn(false);

        mockMvc.perform(get("/manage/isget")
                        .param("openid", "openid-x")
                        .param("state", "false")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("设置失败"));
    }

    @Test
    @DisplayName("P1：manage/setting 响应形状 data:boolean 不变，数据源改为运行态开关")
    void setting_readsRuntimeState() throws Exception {
        mockMvc.perform(get("/manage/setting"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value(true));

        // 运行态切换后立即翻转（大屏控制台 → 小程序端感知链路）
        siteRuntimeState.setBulletEnabled(false);
        mockMvc.perform(get("/manage/setting"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(false));

        siteRuntimeState.setBulletEnabled(true);
        mockMvc.perform(get("/manage/setting"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true));
    }

    @Test
    @DisplayName("P1：site.admin.password 优先于旧键 admin-password（Q10）")
    void login_prefersSiteAdminPassword() throws Exception {
        siteConfigProp.getAdmin().setPassword("site-pwd-1");
        // 旧键仍是 test-admin-pwd：site 键已配置时应优先
        mockMvc.perform(loginPost("site-pwd-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        mockMvc.perform(loginPost(ADMIN_PWD))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-3));
    }

    @Test
    @DisplayName("P1：site 与旧键都未配置密码 → 拒绝登录（防空密码放行）")
    void login_noPasswordConfigured_shouldReject() throws Exception {
        // 重新装配一个旧键也为空的控制器
        AdminPasswordConfigProp emptyOld = new AdminPasswordConfigProp();
        ReflectionTestUtils.setField(emptyOld, "adminPassword", "");
        ReflectionTestUtils.setField(emptyOld, "sendBulletAble", true);
        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        ManageController controller = new ManageController();
        ReflectionTestUtils.setField(controller, "adminPasswordConfigProp", emptyOld);
        ReflectionTestUtils.setField(controller, "activityWinService", activityWinService);
        ReflectionTestUtils.setField(controller, "jwtTokenService", new JwtTokenService(jwtProp));
        ReflectionTestUtils.setField(controller, "jwtProp", jwtProp);
        ReflectionTestUtils.setField(controller, "siteConfigProp", new vip.maosi.weddingServer.meta.SiteConfigProp());
        ReflectionTestUtils.setField(controller, "siteRuntimeState", siteRuntimeState);
        MockMvc fresh = MockMvcBuilders.standaloneSetup(controller)
                .addFilters(new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp))).build();

        fresh.perform(loginPost("whatever-not-empty"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-3));
    }

    @Test
    @DisplayName("GET /manage/login → 400 + code -1（查询串传口令的旧门已焊死）")
    void login_getMethod_shouldReject() throws Exception {
        // 状态码照线上真实行为断言：GlobalErrorHandler 把「方法不支持」映射成 400
        // （本项目的错误统一走 {code,msg} 信封，不是裸 405）
        mockMvc.perform(get("/manage/login").param("pwd", ADMIN_PWD))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value(org.hamcrest.Matchers.containsString("不支持GET请求方式")));
    }

    @Test
    @DisplayName("POST /manage/login 空密码体 → code -3（业务信封，不走校验机制）")
    void login_blankBody_shouldReturnMinus3() throws Exception {
        mockMvc.perform(post("/manage/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"pwd\":\"\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-3))
                .andExpect(jsonPath("$.msg").value("密码不能为空"));
    }
}
