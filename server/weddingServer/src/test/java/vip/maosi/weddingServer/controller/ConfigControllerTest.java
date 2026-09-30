package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link ConfigController} 契约测试（docs/06 §4.3）。
 * 覆盖：公开端点白名单放行（无 Token 200）、public.js 的 Content-Type /
 * 防截断 / no-cache / 可同步加载、screen-verify 双侧 trim 与空密码直通、
 * screen-state 与运行态一致。
 *
 * @author Alex（工程师，移植）
 */
class ConfigControllerTest {

    private MockMvc mockMvc;

    private SiteConfigProp siteConfigProp;
    private SiteRuntimeState siteRuntimeState;
    private SiteSettingService siteSettingService;
    private SitePublicConfigService sitePublicConfigService;

    @BeforeEach
    void setUp() {
        siteConfigProp = new SiteConfigProp();
        siteRuntimeState = new SiteRuntimeState();

        // SitePublicConfigService 依赖 SiteSettingService（读覆盖值），
        // standalone 下用 mock：rawOverride 恒 null → 纯 yaml 默认值
        siteSettingService = mock(SiteSettingService.class);
        when(siteSettingService.rawOverride()).thenReturn(null);
        when(siteSettingService.mergeInto(any())).thenAnswer(inv -> inv.getArgument(0));

        sitePublicConfigService = new SitePublicConfigService();
        ReflectionTestUtils.setField(sitePublicConfigService, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(sitePublicConfigService, "siteSettingService", siteSettingService);

        ConfigController controller = new ConfigController();
        ReflectionTestUtils.setField(controller, "siteRuntimeState", siteRuntimeState);
        ReflectionTestUtils.setField(controller, "sitePublicConfigService", sitePublicConfigService);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    @Test
    @DisplayName("/config/public 无 Token → 白名单放行 200（含 passwordRequired 派生布尔）")
    void publicConfig_whitelisted_shouldReturn200() throws Exception {
        mockMvc.perform(get("/config/public"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.activityCode").value("timePrize"))
                .andExpect(jsonPath("$.data.screen.passwordRequired").value(false))
                .andExpect(jsonPath("$.data.wechatEnabled").value(false))
                // 敏感项绝不下发
                .andExpect(jsonPath("$.data.screen.password").doesNotExist());
    }

    @Test
    @DisplayName("/config/public.js Content-Type 为 application/javascript，no-cache，window.__SITE__ 前缀")
    void publicConfigJs_contentTypeAndCache() throws Exception {
        mockMvc.perform(get("/config/public.js"))
                .andExpect(status().isOk())
                .andExpect(result -> assertThat(
                        result.getResponse().getContentType())
                        .contains("application/javascript"))
                .andExpect(result -> assertThat(
                        result.getResponse().getHeader("Cache-Control")).contains("no-cache"))
                .andExpect(result -> assertThat(
                        result.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8))
                        .startsWith("window.__SITE__=")
                        .endsWith(";"));
    }

    @Test
    @DisplayName("/config/public.js 出现 </ 时转义为 <\\/，防止 script 标签截断")
    void publicConfigJs_escapesClosingTags() throws Exception {
        siteConfigProp.getBrand().setTitle("</script>alert(1)</script>");
        mockMvc.perform(get("/config/public.js"))
                .andExpect(status().isOk())
                .andExpect(result -> {
                    String body = result.getResponse()
                            .getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
                    assertThat(body).doesNotContain("</");
                    assertThat(body).contains("<\\/");
                });
    }

    @Test
    @DisplayName("/config/screen-state 与运行态一致：弹幕开关 / 公告 / 中奖名单 / 派生布尔")
    void screenState_reflectsRuntime() throws Exception {
        siteConfigProp.getScreen().setPassword("door-pwd");
        siteRuntimeState.setBulletEnabled(false);
        siteRuntimeState.setAnnounce("欢迎各位来宾");
        siteRuntimeState.setWinners("[{\"userName\":\"张三\",\"prizeName\":\"一等奖\"}]");

        mockMvc.perform(get("/config/screen-state"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bulletEnabled").value(false))
                .andExpect(jsonPath("$.data.announce").value("欢迎各位来宾"))
                .andExpect(jsonPath("$.data.winnersShowing").value(true))
                .andExpect(jsonPath("$.data.screenPasswordSet").value(true))
                .andExpect(jsonPath("$.data.template").value("full"))
                .andExpect(jsonPath("$.data.activityCode").value("timePrize"));
    }

    @Test
    @DisplayName("/config/screen-verify 未配置密码 → 直接放行 true")
    void screenVerify_noPassword_shouldPass() throws Exception {
        mockMvc.perform(post("/config/screen-verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"anything\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true));
    }

    @Test
    @DisplayName("/config/screen-verify 密码比对：两侧 trim；正确 true / 错误 false")
    void screenVerify_passwordMatch() throws Exception {
        siteConfigProp.getScreen().setPassword("  door-pwd  ");
        mockMvc.perform(post("/config/screen-verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\" door-pwd \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true));

        mockMvc.perform(post("/config/screen-verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"wrong\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(false));
    }

    @Test
    @DisplayName("/config/screen-verify 优先读管理台覆盖值中的大屏密码")
    void screenVerify_readsOverride() throws Exception {
        siteConfigProp.getScreen().setPassword("yaml-pwd");
        when(siteSettingService.rawOverride()).thenReturn(
                "{\"screen\":{\"password\":\"override-pwd\"}}");
        mockMvc.perform(post("/config/screen-verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"override-pwd\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true));
    }
}
