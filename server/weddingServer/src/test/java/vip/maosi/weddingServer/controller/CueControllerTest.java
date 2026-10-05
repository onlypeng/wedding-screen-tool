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
import lombok.val;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.dto.MediaMetaDto;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.dto.ScreenSnapshotDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.MediaService;
import vip.maosi.weddingServer.service.ScreenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicReference;
import java.util.List;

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

    private CueController controller;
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

        controller = new CueController();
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

    /**
     * 造一个环节。
     *
     * <p>公告从本轮起是**设置项**（{@code channels.announce}），所以这里按新形状写入；
     * 旧平铺字段（含 {@code announce}）只在真实链路里由 {@code effective()} 的迁移层兜底，
     * 而本测试把配置服务打了桩、不跑迁移。
     */
    private void addItem(String id, String name, boolean keepBullet, String announce) {
        val item = new PublicConfigDto.Cue.Item()
                .setId(id).setName(name).setKeepBullet(keepBullet);
        if (org.apache.commons.lang3.StringUtils.isNotBlank(announce)) {
            item.getChannels().getAnnounce().getStart()
                    .setMode("resource").setTargets(new ArrayList<>(List.of(announce)));
        }
        config.getCue().getList().add(item);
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
        // 公告从本轮起是「设置项」：环节结束档默认「不干预」= 保持当前公告（不再自动撤掉）。
        // 想让它收场就显式把「公告 · 结束时」配成「停止」——见 stop_announceEndStop。
        assertThat(siteRuntimeState.getAnnounce()).isEqualTo("请新人交换戒指");
        assertThat(siteRuntimeState.isBulletEnabled()).isTrue();       // 弹幕是策略，总要还原

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("结束环节"), dataCaptor.capture(), eq(DefinedCode.CUE));
        assertThat(dataCaptor.getValue())
                .contains("\"cueId\":\"ring\"")
                .contains("\"action\":\"stop\"")
                .contains("\"restore\"");
    }

    // ------------------------------------------------------------------
    //  五个设置项（音乐 / 视频 / 图片 / 背景 / 公告）
    // ------------------------------------------------------------------

    /** 装上大屏服务（设置项动作唯一能落地的出口） */
    private ScreenService withScreenService() {
        ScreenService screenService = mock(ScreenService.class);
        ReflectionTestUtils.setField(controller, "screenService", screenService);
        return screenService;
    }

    private ImageService withImageService() {
        ImageService imageService = mock(ImageService.class);
        when(imageService.screenWallIds()).thenReturn(List.of());
        ReflectionTestUtils.setField(controller, "imageService", imageService);
        return imageService;
    }

    /**
     * 曲库：把若干首曲子装进同一个 mock（**不能每首各建一个 mock**——后者会把字段覆盖掉，
     * 早先那首就查不到了，测试会以「曲目已删除」的路径静默通过）。
     */
    private MediaService withMusicLibrary(Integer... ids) {
        MediaService mediaService = mock(MediaService.class);
        for (Integer id : ids) {
            Media media = new Media();
            media.setId(id);
            when(mediaService.getById(id)).thenReturn(media);
        }
        when(mediaService.toMeta(any())).thenAnswer(inv -> {
            Media media = inv.getArgument(0);
            return new MediaMetaDto()
                    .setId(media.getId())
                    .setUrl("/media/raw/" + media.getId() + ".mp3")
                    .setName(media.getId() == 7 ? "婚礼进行曲" : "爱的礼赞");
        });
        ReflectionTestUtils.setField(controller, "mediaService", mediaService);
        return mediaService;
    }

    private PublicConfigDto.Cue.Channel channel(PublicConfigDto.Cue.Channels items, String key) {
        return switch (key) {
            case "music" -> items.getMusic();
            case "video" -> items.getVideo();
            case "image" -> items.getImage();
            case "background" -> items.getBackground();
            default -> items.getAnnounce();
        };
    }

    @Test
    @DisplayName("cue/start（仪式）：音乐「暂停」→ 落到权威状态")
    void start_ceremony_musicPause() throws Exception {
        ScreenService screen = withScreenService();
        config.getCue().getCeremony().getChannels().getMusic().getStart().setMode("pause");

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        verify(screen).onMusicCtrl("pause");
        verify(screen).publishSnapshot();
    }

    @Test
    @DisplayName("cue/start：音乐「选择资源」多选 → 按组推送（带循环）")
    void start_musicResourceGroup() throws Exception {
        ScreenService screen = withScreenService();
        withMusicLibrary(7, 8);
        PublicConfigDto.Cue.Item item = new PublicConfigDto.Cue.Item().setId("ring").setName("交换戒指");
        item.getChannels().getMusic().getStart()
                .setMode("resource").setTargets(new ArrayList<>(List.of("7", "8"))).setLoop(true);
        config.getCue().getList().add(item);

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ring")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        ArgumentCaptor<List<ScreenSnapshotDto.CueTrack>> captor = ArgumentCaptor.forClass(List.class);
        verify(screen).onMusicPushGroup(captor.capture(), eq(true));
        assertThat(captor.getValue()).hasSize(2);
        assertThat(captor.getValue().get(0).getUrl()).isEqualTo("/media/raw/7.mp3");
        assertThat(captor.getValue().get(1).getName()).isEqualTo("爱的礼赞");
    }

    @Test
    @DisplayName("cue/start：音乐「选择资源」但曲目已被删除 → 不推送、不误播")
    void start_musicResourceMissingMedia() throws Exception {
        ScreenService screen = withScreenService();
        MediaService mediaService = mock(MediaService.class);
        when(mediaService.getById(any())).thenReturn(null);
        ReflectionTestUtils.setField(controller, "mediaService", mediaService);
        PublicConfigDto.Cue.Item item = new PublicConfigDto.Cue.Item().setId("ring").setName("交换戒指");
        item.getChannels().getMusic().getStart().setMode("resource").setTargets(new ArrayList<>(List.of("7")));
        config.getCue().getList().add(item);

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ring")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        Mockito.verify(screen, Mockito.never()).onMusicPush(anyString(), anyString());
        Mockito.verify(screen, Mockito.never()).onMusicPushGroup(any(), Mockito.anyBoolean());
    }

    @Test
    @DisplayName("cue/start：图片「选择资源」→ 整墙替换 + 让各屏重拉 + 丢张数缓存")
    void start_imageResource() throws Exception {
        ScreenService screen = withScreenService();
        ImageService imageService = withImageService();
        config.getCue().getCeremony().getChannels().getImage().getStart()
                .setMode("resource").setTargets(new ArrayList<>(List.of("53", "52")));

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        verify(imageService).replaceScreenWall(List.of(53, 52));
        // 照片墙张数变了必须丢缓存，否则轮播还按旧张数推进
        verify(screen).invalidatePhotoTotal();
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("照片墙"), eq(null), eq(DefinedCode.UPDATE_IMG));
    }

    @Test
    @DisplayName("cue/start：公告「选择资源」常驻 → 推送且不排自动关闭；限时则到点自动关")
    void start_announceResource() throws Exception {
        withScreenService();
        val announce = config.getCue().getCeremony().getChannels().getAnnounce();
        announce.getStart().setMode("resource")
                .setTargets(new ArrayList<>(List.of("请全体来宾起立"))).setPersist(false).setDurationSec(1);

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        assertThat(siteRuntimeState.getAnnounce()).isEqualTo("请全体来宾起立");
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                eq("主持人公告"), eq("请全体来宾起立"), eq(DefinedCode.ANNOUNCE));

        // 到点自动关闭（限时公告的现场语义：说一嘴就撤）
        Thread.sleep(1400);
        assertThat(siteRuntimeState.getAnnounce()).isEmpty();
    }

    @Test
    @DisplayName("cue/stop（仪式）：默认「恢复仪式前」→ 音乐按快照还原")
    void stop_ceremony_restoresMusicByDefault() throws Exception {
        ScreenService screen = withScreenService();
        val music = config.getCue().getCeremony().getChannels().getMusic();
        music.getStart().setMode("pause");
        music.getEnd().setMode("restore");

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        verify(screen).onMusicRestore(anyString(), anyString(), Mockito.anyBoolean(), Mockito.anyBoolean());
        assertThat(siteRuntimeState.getCueActive()).isEmpty();
    }

    @Test
    @DisplayName("cue/stop：显式结束动作优先 —— 音乐配了 stop 就不走「恢复」")
    void stop_endActionWinsOverRestore() throws Exception {
        ScreenService screen = withScreenService();
        config.getCue().getCeremony().getChannels().getMusic().getEnd().setMode("stop");

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        verify(screen).onMusicCtrl("stop");
        Mockito.verify(screen, Mockito.never()).onMusicRestore(anyString(), anyString(),
                Mockito.anyBoolean(), Mockito.anyBoolean());
    }

    @Test
    @DisplayName("cue/stop：公告「结束时=停止」→ 收场把公告关掉")
    void stop_announceEndStop() throws Exception {
        withScreenService();
        addItem("ring", "交换戒指", true, "请新人交换戒指");
        config.getCue().getList().get(0).getChannels().getAnnounce().getEnd().setMode("stop");

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ring")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        assertThat(siteRuntimeState.getAnnounce()).isEqualTo("请新人交换戒指");

        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        assertThat(siteRuntimeState.getAnnounce()).isEmpty();
    }

    @Test
    @DisplayName("cue/save：剔除通道里的派生字段 url / name（否则换曲后留脏地址）")
    void save_stripsDerivedChannelFields() throws Exception {
        String body = "{\"cue\":{\"list\":[{\"id\":\"ring\",\"name\":\"交换戒指\","
                + "\"channels\":{\"music\":{\"name\":\"婚礼进行曲\",\"url\":\"/media/raw/7\","
                + "\"start\":{\"mode\":\"resource\",\"targets\":[\"7\"]}}}}]}}";
        mockMvc.perform(post("/admin/api/cue/save")
                        .contentType(MediaType.APPLICATION_JSON).content(body)
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<String> patchCaptor = ArgumentCaptor.forClass(String.class);
        verify(siteSettingService).savePatch(patchCaptor.capture());
        assertThat(patchCaptor.getValue())
                .contains("\"targets\":[\"7\"]")
                .contains("\"mode\":\"resource\"")
                .doesNotContain("/media/raw/7")
                .doesNotContain("婚礼进行曲");
    }
    // ------------------------------------------------------------------
    //  结束侧「选择资源」 / 环节起点 =「开启仪式时」的样子
    // ------------------------------------------------------------------

    @Test
    @DisplayName("cue/stop（仪式）：结束侧「选择资源」→ 切到所选曲目（而不是还原）")
    void stop_ceremony_endResource() throws Exception {
        ScreenService screen = withScreenService();
        withMusicLibrary(7);
        val music = config.getCue().getCeremony().getChannels().getMusic();
        music.getEnd().setMode("resource").setTargets(new ArrayList<>(List.of("7")));

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        verify(screen).onMusicPush(eq("/media/raw/7.mp3"), eq("婚礼进行曲"));
        // 配了「选择资源」就不再走「恢复仪式前」——显式配置优先
        Mockito.verify(screen, Mockito.never()).onMusicRestore(anyString(), anyString(),
                Mockito.anyBoolean(), Mockito.anyBoolean());
    }

    @Test
    @DisplayName("cue/stop（仪式）：结束侧图片「选择资源」→ 整墙替换")
    void stop_ceremony_endImageResource() throws Exception {
        withScreenService();
        ImageService images = withImageService();
        config.getCue().getCeremony().getChannels().getImage().getEnd()
                .setMode("resource").setTargets(new ArrayList<>(List.of("53", "52")));

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        verify(images).replaceScreenWall(List.of(53, 52));
    }

    @Test
    @DisplayName("切入普通环节：先回到「开启仪式时」的样子，再落本环节的开始项")
    void start_cue_restoresCeremonyBaseline() throws Exception {
        ScreenService screen = withScreenService();
        withMusicLibrary(7);
        // 仪式开始时现场在放这一首 —— 它会成为「仪式基线」
        ScreenSnapshotDto atCeremony = new ScreenSnapshotDto();
        atCeremony.getMusic().setUrl("/media/raw/9.mp3").setName("仪式曲").setPlaying(true);
        when(screen.snapshot()).thenReturn(atCeremony);

        val item = new PublicConfigDto.Cue.Item().setId("bride").setName("新娘入场");
        item.getChannels().getMusic().getStart()
                .setMode("resource").setTargets(new ArrayList<>(List.of("7")));
        config.getCue().getList().add(item);

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        mockMvc.perform(post("/admin/api/cue/start").param("id", "bride")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        // 顺序即语义：先回到基线（仪式曲续播），再切成环节自己的曲子
        val order = Mockito.inOrder(screen);
        order.verify(screen).onMusicRestore(eq("/media/raw/9.mp3"), eq("仪式曲"), eq(false), eq(true));
        order.verify(screen).onMusicPush(eq("/media/raw/7.mp3"), eq("婚礼进行曲"));
        assertThat(siteRuntimeState.getCueBaseline()).isNotBlank();
    }

    @Test
    @DisplayName("没开过仪式时切入环节：沿用旧口径（不按基线回退，但结束仍能还原）")
    void start_cue_withoutCeremonyKeepsLegacySnapshot() throws Exception {
        ScreenService screen = withScreenService();
        val item = new PublicConfigDto.Cue.Item().setId("bride").setName("新娘入场");
        config.getCue().getList().add(item);

        mockMvc.perform(post("/admin/api/cue/start").param("id", "bride")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        Mockito.verify(screen, Mockito.never()).onMusicRestore(anyString(), anyString(),
                Mockito.anyBoolean(), Mockito.anyBoolean());
        assertThat(siteRuntimeState.getCueRestore()).isNotBlank();   // 旧口径：仍记快照
        assertThat(siteRuntimeState.getCueBaseline()).isEmpty();     // 但没有仪式基线
    }

    @Test
    @DisplayName("退出仪式后基线失效：再单独点环节不会回退到旧基线")
    void ceremonyStop_clearsBaseline() throws Exception {
        withScreenService();
        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        assertThat(siteRuntimeState.getCueBaseline()).isNotBlank();

        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());
        assertThat(siteRuntimeState.getCueBaseline()).isEmpty();
    }

    @Test
    @DisplayName("没有快照时「恢复仪式前」不会清空照片墙（缺数据不该造成不可逆破坏）")
    void restoreWithoutSnapshot_doesNotWipeWall() throws Exception {
        withScreenService();
        ImageService images = withImageService();
        config.getCue().getCeremony().getChannels().getImage().getEnd().setMode("restore");
        // 直接置为「仪式进行中」再结束：没有经过 start，因此没有 cueRestore 快照
        siteRuntimeState.setCueActive("ceremony");

        mockMvc.perform(post("/admin/api/cue/stop").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        Mockito.verify(images, Mockito.never()).replaceScreenWall(any());
    }
    @Test
    @DisplayName("仪式基线：媒体取「点击那一刻」，环境取「开始项生效之后」")
    void ceremonyBaseline_splitsMediaAndEnv() throws Exception {
        ScreenService screen = withScreenService();
        withMusicLibrary(7);
        // 用 AtomicReference 让 mock 的「现场状态」真的随动作变化 —— 否则前后两次快照一样，
        // 就测不出「媒体到底取哪一刻」这件事（这正是这条用例存在的理由）
        val currentMusic = new AtomicReference<>("/media/raw/9.mp3");
        when(screen.snapshot()).thenAnswer(inv -> {
            val snap = new ScreenSnapshotDto();
            snap.getMusic().setUrl(currentMusic.get()).setName("现场曲").setPlaying(true);
            return snap;
        });
        Mockito.doAnswer(inv -> {
            currentMusic.set(inv.getArgument(0));
            return null;
        }).when(screen).onMusicPush(anyString(), anyString());

        // 仪式开始：音乐 = 选择资源（一次性动作）/ 公告 = 选择资源（环境）
        val ceremony = config.getCue().getCeremony();
        ceremony.getChannels().getMusic().getStart()
                .setMode("resource").setTargets(new ArrayList<>(List.of("7")));
        ceremony.getChannels().getAnnounce().getStart()
                .setMode("resource").setTargets(new ArrayList<>(List.of("仪式开始")));

        mockMvc.perform(post("/admin/api/cue/start").param("id", "ceremony")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk());

        val baseline = siteRuntimeState.getCueBaseline();
        // 媒体：点击前那首（9.mp3），不是仪式自己推的 7.mp3
        assertThat(baseline).contains("/media/raw/9.mp3").doesNotContain("/media/raw/7.mp3");
        // 环境：仪式生效后的公告（要贯穿整场）
        assertThat(baseline).contains("仪式开始");
        // 退出快照同样是点击那一刻
        assertThat(siteRuntimeState.getCueRestore()).contains("/media/raw/9.mp3");
    }
}
