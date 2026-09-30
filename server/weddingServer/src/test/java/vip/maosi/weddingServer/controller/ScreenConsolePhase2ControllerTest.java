package vip.maosi.weddingServer.controller;

import com.fasterxml.jackson.databind.JsonNode;
import org.apache.commons.lang3.tuple.Pair;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link ScreenController} 二期扩展契约测试（docs/08 §2.1 #8/#9 + §8.2 SC2-BE-1/3）。
 * 覆盖：video 推送（code 7，data {url,mode,name,loop,muted,pauseMusic}）、video-ctrl 走带
 * （code 13）、停止推送、非法动作拒绝，以及「控制动作后 code 20 的 data 与
 * GET /screen/status 完全同形状」。
 *
 * @author Alex（工程师，SC2-BE-1/3）
 */
class ScreenConsolePhase2ControllerTest {

    private MockMvc mockMvc;

    private SiteRuntimeState siteRuntimeState;
    private SessionManagerUtils sessionManagerUtils;

    @BeforeEach
    void setUp() {
        siteRuntimeState = new SiteRuntimeState();
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class)))
                .thenReturn(Pair.of(0, "全部发送完成"));
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(1);
        when(sessionManagerUtils.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(0);

        SiteConfigProp siteConfigProp = new SiteConfigProp();
        SiteSettingService siteSettingService = mock(SiteSettingService.class);
        when(siteSettingService.rawOverride()).thenReturn(null);
        when(siteSettingService.mergeInto(any())).thenAnswer(inv -> inv.getArgument(0));
        SitePublicConfigService sitePublicConfigService = new SitePublicConfigService();
        ReflectionTestUtils.setField(sitePublicConfigService, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(sitePublicConfigService, "siteSettingService", siteSettingService);

        ScreenController controller = new ScreenController();
        ReflectionTestUtils.setField(controller, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(controller, "siteRuntimeState", siteRuntimeState);
        ReflectionTestUtils.setField(controller, "sessionManagerUtils", sessionManagerUtils);
        ReflectionTestUtils.setField(controller, "sitePublicConfigService", sitePublicConfigService);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    private String admin() {
        return TestSecurityHelper.bearer(TestSecurityHelper.adminToken());
    }

    // ------------------------------------------------------------------
    //  鉴权
    // ------------------------------------------------------------------

    @Test
    @DisplayName("video 无 Token → HTTP 401")
    void video_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video").param("url", "/media/raw/9"))
                .andExpect(status().isUnauthorized());
    }

    // ------------------------------------------------------------------
    //  video 推送（code 7）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("video：广播 code 7，data 含 url/mode/loop/muted/pauseMusic；窗口模式 loop 默认 true")
    void video_broadcastsCode7_windowMode() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video")
                        .param("url", "/media/raw/9").param("mode", "window").param("name", "开场花絮")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("播放视频"), dataCaptor.capture(), eq(DefinedCode.VIDEO));
        assertThat(dataCaptor.getValue())
                .contains("\"url\":\"/media/raw/9\"")
                .contains("\"mode\":\"window\"")
                .contains("\"loop\":true")   // 窗口模式默认循环
                .contains("\"pauseMusic\":true");
        // 控制动作后向管理台推 code 20
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), anyString(), eq(DefinedCode.CONSOLE_STATUS));
    }

    @Test
    @DisplayName("video：整屏模式 loop 默认 false；静音参数生效")
    void video_broadcastsCode7_fullMode() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video")
                        .param("url", "/media/raw/9").param("mode", "full").param("muted", "true")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("播放视频"), dataCaptor.capture(), eq(DefinedCode.VIDEO));
        assertThat(dataCaptor.getValue())
                .contains("\"mode\":\"full\"")
                .contains("\"loop\":false")
                .contains("\"muted\":true");
    }

    @Test
    @DisplayName("video：url 传空 = 停止播放（code 7，url 空串）")
    void video_emptyUrl_stops() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video")
                        .param("url", "")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已通知大屏收起视频"));

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("停止视频"), dataCaptor.capture(), eq(DefinedCode.VIDEO));
        assertThat(dataCaptor.getValue()).contains("\"url\":\"\"");
    }

    // ------------------------------------------------------------------
    //  video-ctrl 走带（code 13）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("video-ctrl：广播 code 13（data = {action}）")
    void videoCtrl_broadcastsCode13() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video-ctrl").param("action", "pause")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("视频控制"), dataCaptor.capture(), eq(DefinedCode.VIDEO_CTRL));
        assertThat(dataCaptor.getValue()).contains("\"action\":\"pause\"");
    }

    @Test
    @DisplayName("video-ctrl：非法动作 → code = -1，不广播")
    void videoCtrl_badAction_rejected() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video-ctrl").param("action", "fly")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        Mockito.verify(sessionManagerUtils, Mockito.never())
                .sendMessageToAll(anyString(), anyString(), any(), eq(DefinedCode.VIDEO_CTRL));
    }

    // ------------------------------------------------------------------
    //  code 20 与 HTTP status 同形状（SC2-BE-3）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("code 20 的 data 与 GET /screen/status 的 data 完全同形状（视频指令后）")
    void code20_shapeMatchesStatus() throws Exception {
        mockMvc.perform(post("/admin/api/screen/video-ctrl").param("action", "stop")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        // 会话广播在 SessionManagerUtils.sendMessageToAll(key, msg, data, code) 内部包成
        // {code,msg,data}；这里捕获的是入参 data —— 即状态快照本身（ScreenStatusDto JSON）。
        ArgumentCaptor<String> pushedCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), pushedCaptor.capture(), eq(DefinedCode.CONSOLE_STATUS));
        JsonNode pushed = JsonUtils.readTree(pushedCaptor.getValue());

        String statusBody = mockMvc.perform(get("/admin/api/screen/status")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andReturn().getResponse().getContentAsString();
        JsonNode statusData = JsonUtils.readTree(statusBody).path("data");

        // 结构性保证：两处出口的 data 节点必须逐字段相同
        assertThat(pushed).isEqualTo(statusData);
    }
}
