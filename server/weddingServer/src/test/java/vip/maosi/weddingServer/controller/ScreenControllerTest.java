package vip.maosi.weddingServer.controller;

import org.apache.commons.lang3.tuple.Pair;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.dto.WinnerShowDto;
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

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link ScreenController} 契约测试（docs/06 §4.5 + §6 语义表）。
 * 覆盖：ADMIN 401/403、六端点广播指令码与 data 形状、运行态同步写入、
 * 无大屏在线时如实提示。
 *
 * @author Alex（工程师，移植）
 */
class ScreenControllerTest {

    private MockMvc mockMvc;

    private SiteRuntimeState siteRuntimeState;
    private SessionManagerUtils sessionManagerUtils;

    @BeforeEach
    void setUp() {
        siteRuntimeState = new SiteRuntimeState();
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class)))
                .thenReturn(Pair.of(0, "全部发送完成"));
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(2);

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

    // ------------------------------------------------------------------
    //  鉴权边界
    // ------------------------------------------------------------------

    @Test
    @DisplayName("screen/status 无 Token → HTTP 401")
    void status_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(get("/admin/api/screen/status"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("screen/bullet-switch USER Token → HTTP 403")
    void bulletSwitch_withUserToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(post("/admin/api/screen/bullet-switch").param("enabled", "false")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden());
    }

    // ------------------------------------------------------------------
    //  各端点语义
    // ------------------------------------------------------------------

    @Test
    @DisplayName("screen/status 返回在线数 / 弹幕开关 / 公告 / 中奖名单展示态")
    void status_shape() throws Exception {
        siteRuntimeState.setAnnounce("欢迎");
        mockMvc.perform(get("/admin/api/screen/status")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(2))
                .andExpect(jsonPath("$.data.previews").value(0))
                .andExpect(jsonPath("$.data.bulletEnabled").value(true))
                .andExpect(jsonPath("$.data.bulletEnabledDefault").value(true))
                .andExpect(jsonPath("$.data.announce").value("欢迎"))
                .andExpect(jsonPath("$.data.winnersShowing").value(false))
                .andExpect(jsonPath("$.data.screenPasswordSet").value(false))
                .andExpect(jsonPath("$.data.wsPath").value("/ws/weddingShow"))
                .andExpect(jsonPath("$.data.lifecycle").value("ACTIVE"));
    }

    @Test
    @DisplayName("screen/status：预览窗计入 previews、不计入 online（F2）")
    void status_previewsFromPreviewSession() throws Exception {
        // 无预览连接时 previews=0（已在 status_shape 断言保持成立）；此处覆盖「有预览会话」
        when(sessionManagerUtils.onlineCount(SessionKeys.SCREEN_PREVIEW.name())).thenReturn(1);
        mockMvc.perform(get("/admin/api/screen/status")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.online").value(2))
                .andExpect(jsonPath("$.data.previews").value(1));
    }

    @Test
    @DisplayName("bullet-switch：写运行态 + 广播 code 6（data = \"true\"）")
    void bulletSwitch_broadcastsCode6() throws Exception {
        mockMvc.perform(post("/admin/api/screen/bullet-switch").param("enabled", "false")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(false));

        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("弹幕开关"),
                eq("false"), eq(DefinedCode.BULLET_SWITCH));
        org.assertj.core.api.Assertions.assertThat(siteRuntimeState.isBulletEnabled()).isFalse();
    }

    @Test
    @DisplayName("announce（docs/06 body 形态）：写运行态 + 广播 code 4（data = 公告文本）")
    void announce_bodyForm_broadcastsCode4() throws Exception {
        mockMvc.perform(post("/admin/api/screen/announce")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"请大家入座\"}")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("公告已推送（2 台大屏）"));

        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("主持人公告"),
                eq("请大家入座"), eq(DefinedCode.ANNOUNCE));
        org.assertj.core.api.Assertions.assertThat(siteRuntimeState.getAnnounce()).isEqualTo("请大家入座");
    }

    @Test
    @DisplayName("announce（主仓库参数形态兼容）：空文本关闭公告并清运行态")
    void announce_paramForm_close() throws Exception {
        siteRuntimeState.setAnnounce("旧公告");
        mockMvc.perform(post("/admin/api/screen/announce").param("text", "")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已关闭公告"));

        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("主持人公告"),
                eq(""), eq(DefinedCode.ANNOUNCE));
        org.assertj.core.api.Assertions.assertThat(siteRuntimeState.getAnnounce()).isEmpty();
    }

    @Test
    @DisplayName("clear-bullet：广播 code 3；无大屏在线时如实提示")
    void clearBullet_broadcastsCode3AndOfflineHint() throws Exception {
        mockMvc.perform(post("/admin/api/screen/clear-bullet")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已通知大屏清屏"));
        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("清空弹幕"),
                isNull(), eq(DefinedCode.CLEAR_BULLET));

        // 无大屏在线：sendMessageToAll 返回失败 → 如实提示
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class)))
                .thenReturn(Pair.of(-1, "sessions为空,发送失败"));
        mockMvc.perform(post("/admin/api/screen/clear-bullet")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("当前没有大屏在线，无需清屏"));
    }

    @Test
    @DisplayName("refresh-image：广播 code 2")
    void refreshImage_broadcastsCode2() throws Exception {
        mockMvc.perform(post("/admin/api/screen/refresh-image")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk());
        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("更新图片"),
                isNull(), eq(DefinedCode.UPDATE_IMG));
    }

    @Test
    @DisplayName("show-winners：写运行态 + 广播 code 5（data 为名单 JSON，不含 openid）")
    void showWinners_broadcastsCode5() throws Exception {
        mockMvc.perform(post("/admin/api/screen/show-winners")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[{\"userName\":\"张三\",\"prizeName\":\"一等奖\",\"avatarUrl\":\"http://a\"}]")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已推送 1 条中奖记录（2 台大屏）"));

        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("展示中奖名单"),
                anyString(), eq(DefinedCode.SHOW_WINNERS));
        String stored = siteRuntimeState.getWinners();
        org.assertj.core.api.Assertions.assertThat(stored).contains("张三").contains("一等奖");
        // 大屏广播内容绝不含 openid 之类的敏感字段
        org.assertj.core.api.Assertions.assertThat(stored).doesNotContain("openid");
        org.assertj.core.api.Assertions.assertThat(siteRuntimeState.isWinnersShowing()).isTrue();
    }

    @Test
    @DisplayName("show-winners 空数组 = 关闭展示（清运行态 + 广播 code 5 空 data）")
    void showWinners_emptyList_closes() throws Exception {
        siteRuntimeState.setWinners("[{\"userName\":\"张三\",\"prizeName\":\"一等奖\"}]");
        mockMvc.perform(post("/admin/api/screen/show-winners")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[]")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已关闭大屏中奖名单"));

        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("关闭中奖名单"),
                eq(""), eq(DefinedCode.SHOW_WINNERS));
        org.assertj.core.api.Assertions.assertThat(siteRuntimeState.getWinners()).isEmpty();
        org.assertj.core.api.Assertions.assertThat(siteRuntimeState.isWinnersShowing()).isFalse();
    }

    @Test
    @DisplayName("show-winners 全 null 条目 → code = -1（没有可展示内容），不写运行态")
    void showWinners_allNull_shouldReject() throws Exception {
        mockMvc.perform(post("/admin/api/screen/show-winners")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[null]")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        verify(sessionManagerUtils, never()).sendMessageToAll(anyString(), anyString(), any(), eq(DefinedCode.SHOW_WINNERS));
    }

    // ------------------------------------------------------------------
    //  静态工厂兜底（WinnerShowDto 链式默认值）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("WinnerShowDto 默认空构造可链式填充（大屏展示结构）")
    void winnerShowDto_chainable() {
        WinnerShowDto dto = new WinnerShowDto().setUserName("李四").setPrizeName("二等奖");
        org.assertj.core.api.Assertions.assertThat(dto.getUserName()).isEqualTo("李四");
    }
}
