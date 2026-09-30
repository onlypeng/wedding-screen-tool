package vip.maosi.weddingServer.controller;

import org.apache.commons.lang3.tuple.Pair;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.dto.PublicConfigDto;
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

import java.util.ArrayList;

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
 * {@link CueController} 契约测试（docs/08 §2.2 + §8.2 SC2-BE-2/3）。
 * 覆盖：list 形状、save 剔除派生字段 + 广播 code 2、start（普通 / 仪式）改公告与弹幕 +
 * 广播 code 8、stop 按快照回落 + 广播 code 8（带 restore）、以及写指令后向管理台推 code 20。
 *
 * @author Alex（工程师，SC2-BE-2/3）
 */
class CueControllerTest {

    private MockMvc mockMvc;

    private SitePublicConfigService sitePublicConfigService;
    private SiteSettingService siteSettingService;
    private SiteRuntimeState siteRuntimeState;
    private SessionManagerUtils sessionManagerUtils;

    private PublicConfigDto config;

    @BeforeEach
    void setUp() {
        siteRuntimeState = new SiteRuntimeState();
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class)))
                .thenReturn(Pair.of(0, "全部发送完成"));
        when(sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(1);
        when(sessionManagerUtils.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(0);

        config = new PublicConfigDto();
        config.setCue(new PublicConfigDto.Cue()
                .setCeremony(new PublicConfigDto.Cue.Ceremony())
                .setList(new ArrayList<>()));

        sitePublicConfigService = mock(SitePublicConfigService.class);
        when(sitePublicConfigService.effective()).thenReturn(config);

        siteSettingService = mock(SiteSettingService.class);

        SiteConfigProp siteConfigProp = new SiteConfigProp();

        CueController controller = new CueController();
        ReflectionTestUtils.setField(controller, "sitePublicConfigService", sitePublicConfigService);
        ReflectionTestUtils.setField(controller, "siteSettingService", siteSettingService);
        ReflectionTestUtils.setField(controller, "siteRuntimeState", siteRuntimeState);
        ReflectionTestUtils.setField(controller, "sessionManagerUtils", sessionManagerUtils);
        ReflectionTestUtils.setField(controller, "siteConfigProp", siteConfigProp);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    private String admin() {
        return TestSecurityHelper.bearer(TestSecurityHelper.adminToken());
    }

    private void addItem(String id, String name, boolean keepBullet, String announce) {
        config.getCue().getList().add(new PublicConfigDto.Cue.Item()
                .setId(id).setName(name).setKeepBullet(keepBullet).setAnnounce(announce));
    }

    // ------------------------------------------------------------------
    //  鉴权 + list 形状
    // ------------------------------------------------------------------

    @Test
    @DisplayName("cue/list 无 Token → HTTP 401")
    void list_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(get("/admin/api/cue/list")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("cue/list：返回 {cue, active} 形状")
    void list_shape() throws Exception {
        addItem("ring", "交换戒指", true, "");
        mockMvc.perform(get("/admin/api/cue/list").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.active").value(""))
                .andExpect(jsonPath("$.data.cue.list[0].id").value("ring"))
                .andExpect(jsonPath("$.data.cue.ceremony.silenceBullet").value(true));
    }

    // ------------------------------------------------------------------
    //  save（code 2）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("cue/save：剔除派生字段 musicUrl/musicName 后保存，并广播 code 2")
    void save_stripsDerivedFieldsAndBroadcastsCode2() throws Exception {
        String body = "{\"cue\":{\"list\":[{\"id\":\"ring\",\"name\":\"交换戒指\",\"musicId\":7,"
                + "\"musicUrl\":\"/media/raw/7\",\"musicName\":\"婚礼进行曲\",\"keepBullet\":false}]}}";
        mockMvc.perform(post("/admin/api/cue/save")
                        .contentType(MediaType.APPLICATION_JSON).content(body)
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<String> patchCaptor = ArgumentCaptor.forClass(String.class);
        verify(siteSettingService).savePatch(patchCaptor.capture());
        assertThat(patchCaptor.getValue())
                .contains("\"cue\"")
                .contains("\"ring\"")
                .contains("\"musicId\":7")
                .doesNotContain("musicUrl")
                .doesNotContain("musicName");

        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("环节编排更新"), eq(null), eq(DefinedCode.UPDATE_IMG));
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), anyString(), eq(DefinedCode.CONSOLE_STATUS));
    }

    @Test
    @DisplayName("cue/save：body 缺 cue 对象 → code = -1")
    void save_missingCue_shouldReject() throws Exception {
        mockMvc.perform(post("/admin/api/cue/save")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"x\":1}")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    // ------------------------------------------------------------------
    //  start（code 8）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("cue/start：不存在的环节 → code = -1，不广播")
    void start_unknownId_shouldReject() throws Exception {
        mockMvc.perform(post("/admin/api/cue/start").param("id", "ghost")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        Mockito.verify(sessionManagerUtils, Mockito.never())
                .sendMessageToAll(anyString(), anyString(), any(), eq(DefinedCode.CUE));
    }

    @Test
    @DisplayName("cue/start：普通环节 → 激活态置位 + 广播 code 8（cueId/action=start）+ 静默弹幕 + code 20")
    void start_validCue_broadcastsCode8() throws Exception {
        addItem("ring", "交换戒指", false, "请新人交换戒指");
        mockMvc.perform(post("/admin/api/cue/start").param("id", "ring")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        assertThat(siteRuntimeState.getCueActive()).isEqualTo("ring");
        assertThat(siteRuntimeState.getAnnounce()).isEqualTo("请新人交换戒指");
        assertThat(siteRuntimeState.isBulletEnabled()).isFalse();
        // 快照已记（stop 时可回落）
        assertThat(siteRuntimeState.getCueRestore()).isNotEmpty();

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("切入环节"), dataCaptor.capture(), eq(DefinedCode.CUE));
        assertThat(dataCaptor.getValue())
                .contains("\"cueId\":\"ring\"").contains("\"action\":\"start\"");
        // keepBullet=false → 服务端强制静默
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("弹幕开关"), eq("false"), eq(DefinedCode.BULLET_SWITCH));
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), anyString(), eq(DefinedCode.CONSOLE_STATUS));
    }

    @Test
    @DisplayName("cue/start：ceremony 仪式模式 → 激活态=ceremony + 静默弹幕 + code 20")
    void start_ceremony_setsActive() throws Exception {
        config.getCue().getCeremony().setSilenceBullet(true);
        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        assertThat(siteRuntimeState.getCueActive()).isEqualTo("ceremony");
        assertThat(siteRuntimeState.isBulletEnabled()).isFalse();
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("控制台状态"), anyString(), eq(DefinedCode.CONSOLE_STATUS));
    }

    // ------------------------------------------------------------------
    //  stop（code 8 + restore）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("cue/stop：无进行中环节 → 直接成功；有 → 广播 code 8（action=stop+restore）并回落")
    void stop_restoresSnapshot() throws Exception {
        // 无环节
        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("当前没有进行中的环节"));

        // 先切入一个环节（记下快照：公告 = ""、弹幕 = true）
        addItem("ring", "交换戒指", false, "请新人交换戒指");
        mockMvc.perform(post("/admin/api/cue/start").param("id", "ring")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        assertThat(siteRuntimeState.getCueActive()).isEqualTo("ring");

        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        assertThat(siteRuntimeState.getCueActive()).isEmpty();
        assertThat(siteRuntimeState.getAnnounce()).isEmpty();          // 回到空闲快照
        assertThat(siteRuntimeState.isBulletEnabled()).isTrue();       // 弹幕恢复

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("结束环节"), dataCaptor.capture(), eq(DefinedCode.CUE));
        assertThat(dataCaptor.getValue())
                .contains("\"cueId\":\"ring\"")
                .contains("\"action\":\"stop\"")
                .contains("\"restore\"");
    }
}
