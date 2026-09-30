package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@code GET /config/screen-state} 一期扩展字段测试（docs/08 §2.5，SC1-BE-1）。
 * 覆盖：大屏重连拉齐所需的新字段默认值，以及 {@code musicMode} 旧值归一同样在
 * screen-state 上生效（与 /config/public 同源）。
 *
 * @author Alex（工程师，SC1-BE-1）
 */
class ScreenStatePhase1ControllerTest {

    private MockMvc mockMvc;
    private SiteConfigProp siteConfigProp;
    private SiteSettingService siteSettingService;
    /** null = 恒等合并（纯 yaml 默认）；非 null = 覆盖值里的 musicMode 设成该值 */
    private String overrideMusicMode;

    @BeforeEach
    void setUp() {
        siteConfigProp = new SiteConfigProp();
        SiteRuntimeState siteRuntimeState = new SiteRuntimeState();

        siteSettingService = mock(SiteSettingService.class);
        when(siteSettingService.rawOverride()).thenReturn(null);
        when(siteSettingService.mergeInto(any())).thenAnswer(inv -> {
            PublicConfigDto base = inv.getArgument(0);
            if (overrideMusicMode != null) {
                base.getScreen().setMusicMode(overrideMusicMode);
            }
            return base;
        });

        SitePublicConfigService sitePublicConfigService = new SitePublicConfigService();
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
    @DisplayName("screen-state 新增字段默认值（background/backgroundColor/musicMode/masterMute/musicPlaylist/transitionMs）")
    void screenState_extendedDefaults() throws Exception {
        mockMvc.perform(get("/config/screen-state"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.transitionMs").value(1000))
                .andExpect(jsonPath("$.data.background").value("stars"))
                .andExpect(jsonPath("$.data.backgroundColor").value("#000000"))
                .andExpect(jsonPath("$.data.musicMode").value("sequence"))
                .andExpect(jsonPath("$.data.masterMute").value(false))
                .andExpect(jsonPath("$.data.musicPlaylist").isArray())
                .andExpect(jsonPath("$.data.musicPlaylist").isEmpty());
    }

    @Test
    @DisplayName("screen-state 的 musicMode 旧值归一：覆盖值 loop → sequence")
    void screenState_musicModeLegacyNormalized() throws Exception {
        overrideMusicMode = "loop";
        mockMvc.perform(get("/config/screen-state"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.musicMode").value("sequence"));
    }
}
