package vip.maosi.weddingServer.controller;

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
 * {@link ScreenController} 一期扩展契约测试（docs/08 §2.1 + §8.1 SC1-BE-2/3）。
 * 覆盖：6 个新端点（media-seek / music-ctrl / music / photo-ctrl / photo-jump /
 * bullet-reset）的广播指令码与 data 形状、越界与非法动作拒绝、status 扩展字段
 * （photoIndex / cacheState）、以及控制动作后向管理台会话推送 code 20（CONSOLE_STATUS）。
 *
 * @author Alex（工程师，SC1-BE-2/3）
 */
class ScreenConsolePhase1ControllerTest {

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
    @DisplayName("media-seek 无 Token → HTTP 401")
    void mediaSeek_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(post("/admin/api/screen/media-seek")
                        .param("type", "music").param("current", "10"))
                .andExpect(status().isUnauthorized());
    }

    // ------------------------------------------------------------------
    //  媒体跳转 / 走带 / 推送
    // ------------------------------------------------------------------

    @Test
    @DisplayName("media-seek：广播 code 10，data = {type:music, current}")
    void mediaSeek_broadcastsCode10() throws Exception {
        mockMvc.perform(post("/admin/api/screen/media-seek")
                        .param("type", "music").param("current", "62.5")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("媒体跳转"), dataCaptor.capture(), eq(DefinedCode.MEDIA_SEEK));
        assertThat(dataCaptor.getValue()).contains("\"type\":\"music\"").contains("\"current\":62.5");
        // 控制动作后向管理台推 code 20
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), anyString(), eq(DefinedCode.CONSOLE_STATUS));
    }

    @Test
    @DisplayName("media-seek：位置越界（<0 / >86400）→ code = -1，不广播")
    void mediaSeek_outOfRange_shouldReject() throws Exception {
        mockMvc.perform(post("/admin/api/screen/media-seek")
                        .param("type", "music").param("current", "-1")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        mockMvc.perform(post("/admin/api/screen/media-seek")
                        .param("type", "video").param("current", "99999")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        Mockito.verify(sessionManagerUtils, Mockito.never())
                .sendMessageToAll(anyString(), anyString(), any(), eq(DefinedCode.MEDIA_SEEK));
    }

    @Test
    @DisplayName("music-ctrl：广播 code 12（data = {action}）；非法动作 → code = -1")
    void musicCtrl_broadcastsCode12AndRejectsBadAction() throws Exception {
        mockMvc.perform(post("/admin/api/screen/music-ctrl").param("action", "next")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("音乐控制"), dataCaptor.capture(), eq(DefinedCode.MUSIC_CTRL));
        assertThat(dataCaptor.getValue()).contains("\"action\":\"next\"");

        mockMvc.perform(post("/admin/api/screen/music-ctrl").param("action", "fly")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("music：推送广播 code 11（data = {url,name}）；url 空 = 停止推送")
    void musicPush_broadcastsCode11() throws Exception {
        mockMvc.perform(post("/admin/api/screen/music")
                        .param("url", "/media/raw/7").param("name", "婚礼进行曲")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("推送音乐"), dataCaptor.capture(), eq(DefinedCode.MUSIC_PUSH));
        assertThat(dataCaptor.getValue()).contains("\"url\":\"/media/raw/7\"").contains("婚礼进行曲");

        // 空 url = 停止推送
        mockMvc.perform(post("/admin/api/screen/music")
                        .param("url", "")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已通知大屏停止推送，歌单继续"));
    }

    // ------------------------------------------------------------------
    //  照片墙走带
    // ------------------------------------------------------------------

    @Test
    @DisplayName("photo-ctrl：广播 code 14（data = {action}）；非法动作 → code = -1")
    void photoCtrl_broadcastsCode14() throws Exception {
        mockMvc.perform(post("/admin/api/screen/photo-ctrl").param("action", "pause")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("照片墙控制"), dataCaptor.capture(), eq(DefinedCode.PHOTO_CTRL));
        assertThat(dataCaptor.getValue()).contains("\"action\":\"pause\"");

        mockMvc.perform(post("/admin/api/screen/photo-ctrl").param("action", "rewind")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("photo-jump：广播 code 14（data = {action:jump, index}）；index<0 → code = -1")
    void photoJump_broadcastsCode14() throws Exception {
        mockMvc.perform(post("/admin/api/screen/photo-jump").param("index", "3")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已跳转到第 4 张"));

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("照片墙跳转"), dataCaptor.capture(), eq(DefinedCode.PHOTO_CTRL));
        assertThat(dataCaptor.getValue()).contains("\"action\":\"jump\"").contains("\"index\":3");

        mockMvc.perform(post("/admin/api/screen/photo-jump").param("index", "-2")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    // ------------------------------------------------------------------
    //  弹幕恢复默认
    // ------------------------------------------------------------------

    @Test
    @DisplayName("bullet-reset：回到 site.features.send-bullet 并广播 code 6")
    void bulletReset_broadcastsCode6() throws Exception {
        siteRuntimeState.setBulletEnabled(false); // 先改过，再恢复默认
        mockMvc.perform(post("/admin/api/screen/bullet-reset")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true))
                .andExpect(jsonPath("$.msg").value("已恢复为允许弹幕"));

        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("弹幕开关"), eq("true"), eq(DefinedCode.BULLET_SWITCH));
        assertThat(siteRuntimeState.isBulletEnabled()).isTrue();
    }

    // ------------------------------------------------------------------
    //  状态扩展
    // ------------------------------------------------------------------

    @Test
    @DisplayName("screen/status：扩展字段 photoIndex / cacheState（一期默认 -1 / 空串）")
    void status_extendedFields() throws Exception {
        mockMvc.perform(get("/admin/api/screen/status")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(1))
                .andExpect(jsonPath("$.data.photoIndex").value(-1))
                .andExpect(jsonPath("$.data.cacheState").value(""))
                .andExpect(jsonPath("$.data.bulletEnabledDefault").value(true));
    }
}
