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
import vip.maosi.weddingServer.service.ScreenClockService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link ScreenController} 三期扩展契约测试（docs/08 §8.3 SC3-BE-1/2/3）。
 *
 * <p>覆盖：{@code live-state}（鉴权 / 形状 / 消费者心跳与 peek）、真实生命周期
 * （IDLE ↔ ACTIVE）、{@code photoIndex} 由上行进度驱动、{@code cache-sync}/{@code cache-clear}
 * 的广播指令码（15/16）与 {@code cacheState} 语义、以及 code 20 仍与 HTTP status 同形状。
 *
 * @author Alex（工程师，SC3-BE-1/2/3）
 */
class ScreenConsolePhase3ControllerTest {

    private MockMvc mockMvc;

    private SiteRuntimeState siteRuntimeState;
    private SessionManagerUtils sessionManagerUtils;
    private ScreenClockService screenClock;

    @BeforeEach
    void setUp() {
        siteRuntimeState = new SiteRuntimeState();
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class)))
                .thenReturn(Pair.of(0, "全部发送完成"));
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(1);
        when(sessionManagerUtils.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(0);

        // 真实时钟 + 小窗口；sessionManagerUtils 用 mock，便于切换「在线 / 不在线」
        screenClock = new ScreenClockService();
        screenClock.setWindows(1000L, 2000L);
        ReflectionTestUtils.setField(screenClock, "sessionManagerUtils", sessionManagerUtils);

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
        ReflectionTestUtils.setField(controller, "screenClock", screenClock);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    private String admin() {
        return TestSecurityHelper.bearer(TestSecurityHelper.adminToken());
    }

    // ------------------------------------------------------------------
    //  live-state（SC3-BE-2）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("live-state 无 Token → HTTP 401")
    void liveState_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(get("/admin/api/screen/live-state")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("live-state：返回三个瞬态字段 + photoIndex + lifecycle（与 status 同源）")
    void liveState_shape() throws Exception {
        siteRuntimeState.setScreenProgress("{\"hash\":\"h\",\"index\":3,\"ts\":1}");
        siteRuntimeState.setScreenMusicState("{\"name\":\"x\",\"current\":1}");
        mockMvc.perform(get("/admin/api/screen/live-state").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.photoIndex").value(3))
                .andExpect(jsonPath("$.data.screenMusicState").value("{\"name\":\"x\",\"current\":1}"))
                .andExpect(jsonPath("$.data.screenProgress").value("{\"hash\":\"h\",\"index\":3,\"ts\":1}"))
                .andExpect(jsonPath("$.data.lifecycle").value("ACTIVE")); // 有 1 台大屏在线
    }

    @Test
    @DisplayName("live-state：无消费者 → IDLE；非 peek 轮询续期 → ACTIVE；peek 不续期")
    void liveState_consumerHeartbeat() throws Exception {
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(0);

        // peek=true（探针）：只读不续期 → 从未有消费者 → IDLE
        mockMvc.perform(get("/admin/api/screen/live-state").param("peek", "true")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(jsonPath("$.data.lifecycle").value("IDLE"));

        // 非 peek（控制台 1s 轮询）：续期消费者 → ACTIVE
        mockMvc.perform(get("/admin/api/screen/live-state").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(jsonPath("$.data.lifecycle").value("ACTIVE"));

        // 再 peek：仍有新鲜消费者（1s 内）→ 仍 ACTIVE
        mockMvc.perform(get("/admin/api/screen/live-state").param("peek", "true")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(jsonPath("$.data.lifecycle").value("ACTIVE"));
    }

    // ------------------------------------------------------------------
    //  生命周期 / 进度（SC3-BE-1/2）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("status：无大屏在线且从未有消费者 → lifecycle=IDLE（photoIndex 由进度驱动）")
    void status_idleWhenNoConsumers() throws Exception {
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(0);
        siteRuntimeState.setScreenProgress("{\"index\":5}");
        mockMvc.perform(get("/admin/api/screen/status").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.lifecycle").value("IDLE"))
                .andExpect(jsonPath("$.data.photoIndex").value(5));
    }

    @Test
    @DisplayName("status：现场无大屏但管理台控制台在线 → lifecycle=ACTIVE，且 online 仍为 0")
    void status_activeWhenAdminWatchOnline() throws Exception {
        // 「打开大屏控制」本身就是一个真实消费者（ADMIN_WATCH 观察会话）：
        // 否则控制台一进来就显示『已停摆』，看着像故障、其实只是现场屏还没开。
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(0);
        when(sessionManagerUtils.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(1);
        mockMvc.perform(get("/admin/api/screen/status").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.lifecycle").value("ACTIVE"))
                // 控制台**只算消费者、不算在线大屏**：online 必须仍是 0
                .andExpect(jsonPath("$.data.online").value(0));
    }

    @Test
    @DisplayName("status：有大屏在线 → lifecycle=ACTIVE（一/二期旧行为不回退）")
    void status_activeWhenOnline() throws Exception {
        mockMvc.perform(get("/admin/api/screen/status").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(jsonPath("$.data.lifecycle").value("ACTIVE"))
                .andExpect(jsonPath("$.data.photoIndex").value(-1));
    }

    // ------------------------------------------------------------------
    //  资源缓存（SC3-BE-3）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("cache-sync：广播 code 15 + cacheState 置「同步中」+ 推 code 20")
    void cacheSync_broadcastsCode15() throws Exception {
        mockMvc.perform(post("/admin/api/screen/cache-sync").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("缓存大屏资源"), isNull(), eq(DefinedCode.CACHE_SYNC));
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), anyString(), eq(DefinedCode.CONSOLE_STATUS));

        JsonNode cached = JsonUtils.readTree(siteRuntimeState.getCacheState());
        assertThat(cached.path("caching").asBoolean()).isTrue();
    }

    @Test
    @DisplayName("cache-clear：广播 code 16 + cacheState 清空 + 推 code 20")
    void cacheClear_broadcastsCode16() throws Exception {
        siteRuntimeState.setCacheState("{\"cached\":5,\"total\":5,\"caching\":false}");
        mockMvc.perform(post("/admin/api/screen/cache-clear").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("清理资源缓存"), isNull(), eq(DefinedCode.CACHE_CLEAR));
        assertThat(siteRuntimeState.getCacheState()).isEmpty();

        mockMvc.perform(get("/admin/api/screen/status").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(jsonPath("$.data.cacheState").value(""));
    }

    // ------------------------------------------------------------------
    //  code 20 与 HTTP status 同形状（回归）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("code 20 的 data 与 GET /screen/status 的 data 完全同形状（三期扩展后）")
    void code20_shapeStillMatchesStatus() throws Exception {
        mockMvc.perform(post("/admin/api/screen/cache-sync").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        ArgumentCaptor<String> pushedCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), pushedCaptor.capture(), eq(DefinedCode.CONSOLE_STATUS));
        JsonNode pushed = JsonUtils.readTree(pushedCaptor.getValue());

        String statusBody = mockMvc.perform(get("/admin/api/screen/status")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andReturn().getResponse().getContentAsString();
        JsonNode statusData = JsonUtils.readTree(statusBody).path("data");

        assertThat(pushed).isEqualTo(statusData);
    }
}
