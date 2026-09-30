package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link AdminSettingController} 契约测试（docs/06 §4.2）。
 * 覆盖：ADMIN 401/403、GET 形状（config/override/customized + 脱敏）、
 * JSON patch 深合并保存、screen 静默字段不广播、reset 清覆盖值。
 *
 * @author Alex（工程师，移植）
 */
class AdminSettingControllerTest {

    private MockMvc mockMvc;

    private SiteSettingService siteSettingService;
    private SessionManagerUtils sessionManagerUtils;
    private SitePublicConfigService sitePublicConfigService;

    @BeforeEach
    void setUp() {
        siteSettingService = Mockito.mock(SiteSettingService.class);
        Mockito.when(siteSettingService.mergeInto(any())).thenAnswer(inv -> inv.getArgument(0));
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);
        Mockito.when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class)))
                .thenReturn(org.apache.commons.lang3.tuple.Pair.of(-1, "sessions为空,发送失败"));

        // 真实 SitePublicConfigService（yaml 默认值）+ mock 掉持久层
        vip.maosi.weddingServer.meta.SiteConfigProp siteConfigProp = new vip.maosi.weddingServer.meta.SiteConfigProp();
        sitePublicConfigService = new SitePublicConfigService();
        ReflectionTestUtils.setField(sitePublicConfigService, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(sitePublicConfigService, "siteSettingService", siteSettingService);

        AdminSettingController controller = new AdminSettingController();
        ReflectionTestUtils.setField(controller, "siteSettingService", siteSettingService);
        ReflectionTestUtils.setField(controller, "sitePublicConfigService", sitePublicConfigService);
        ReflectionTestUtils.setField(controller, "sessionManagerUtils", sessionManagerUtils);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    @Test
    @DisplayName("setting/public 无 Token → HTTP 401；USER Token → HTTP 403")
    void authBoundary() throws Exception {
        mockMvc.perform(get("/admin/api/setting/public")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/admin/api/setting/public")
                        .header(JwtAuthFilter.HEADER,
                                TestSecurityHelper.bearer(TestSecurityHelper.userToken("openid-u1", 1))))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("GET setting/public：无覆盖值时 customized=false，override=null")
    void getSetting_noOverride() throws Exception {
        when(siteSettingService.rawOverride()).thenReturn(null);
        when(siteSettingService.hasOverride()).thenReturn(false);

        mockMvc.perform(get("/admin/api/setting/public")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.customized").value(false))
                .andExpect(jsonPath("$.data.override").doesNotExist())
                .andExpect(jsonPath("$.data.config.screen.passwordRequired").value(false));
    }

    @Test
    @DisplayName("GET setting/public：覆盖值中的 screen.password 回读被抹为空串（脱敏）")
    void getSetting_masksPassword() throws Exception {
        when(siteSettingService.rawOverride()).thenReturn(
                "{\"brand\":{\"title\":\"覆盖标题\"},\"screen\":{\"password\":\"plain-pwd\"}}");
        when(siteSettingService.hasOverride()).thenReturn(true);

        mockMvc.perform(get("/admin/api/setting/public")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.customized").value(true))
                .andExpect(jsonPath("$.data.override.screen.password").value(""))
                .andExpect(jsonPath("$.data.override.brand.title").value("覆盖标题"));
    }

    @Test
    @DisplayName("POST setting/public：patch 落库 + screen 非静默字段触发广播 code 2")
    void saveSetting_screenVisibleFields_broadcast() throws Exception {
        mockMvc.perform(post("/admin/api/setting/public")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"screen\":{\"template\":\"polaroid\"}}")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<String> patchCaptor = ArgumentCaptor.forClass(String.class);
        verify(siteSettingService).savePatch(patchCaptor.capture());
        assertThat(patchCaptor.getValue()).contains("polaroid");

        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("更新图片"), any(), eq(DefinedCode.UPDATE_IMG));
    }

    @Test
    @DisplayName("POST setting/public：仅改静默字段（screen.password）不广播")
    void saveSetting_silentFields_noBroadcast() throws Exception {
        mockMvc.perform(post("/admin/api/setting/public")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"screen\":{\"password\":\"new-pwd\"}}")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk());

        verify(siteSettingService).savePatch(anyString());
        verify(sessionManagerUtils, never()).sendMessageToAll(anyString(), anyString(), any(), eq(DefinedCode.UPDATE_IMG));
    }

    @Test
    @DisplayName("POST setting/public：请求体非 JSON 对象 → code = -1")
    void saveSetting_badBody() throws Exception {
        mockMvc.perform(post("/admin/api/setting/public")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[1,2,3]")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("POST setting/reset：删覆盖值 + 广播 code 2")
    void resetSetting() throws Exception {
        mockMvc.perform(post("/admin/api/setting/reset")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已恢复为配置文件中的默认值"));

        verify(siteSettingService).reset();
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("更新图片"), any(), eq(DefinedCode.UPDATE_IMG));
    }

    @Test
    @DisplayName("JsonUtils.deepMerge：对象递归合并、数组整体替换、null 保留原值")
    void deepMerge_semantics() {
        JsonNode base = vip.maosi.weddingServer.util.JsonUtils.readTree(
                "{\"a\":{\"x\":1,\"y\":2},\"photos\":[1,2],\"keep\":\"v\"}");
        JsonNode patch = vip.maosi.weddingServer.util.JsonUtils.readTree(
                "{\"a\":{\"y\":9},\"photos\":[3],\"keep\":null}");
        JsonNode merged = vip.maosi.weddingServer.util.JsonUtils.deepMerge(base, patch);
        assertThat(merged.path("a").path("x").asInt()).isEqualTo(1);
        assertThat(merged.path("a").path("y").asInt()).isEqualTo(9);
        assertThat(merged.path("photos").size()).isEqualTo(1);
        assertThat(merged.path("photos").get(0).asInt()).isEqualTo(3);
        assertThat(merged.path("keep").asText()).isEqualTo("v");
    }
}
