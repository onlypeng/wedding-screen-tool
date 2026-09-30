package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * {@link SitePublicConfigService} 一期配置拼装测试（docs/08 §4.1 / §4.2，SC1-BE-1）。
 * 覆盖：PublicScreen 新增字段默认值、Cue 默认形状、musicMode 旧值归一（loop / order
 * → sequence，single / random / once 保留，未知值回落 sequence）。
 *
 * @author Alex（工程师，SC1-BE-1）
 */
class ScreenConfigPhase1Test {

    private SitePublicConfigService service;
    private SiteConfigProp siteConfigProp;
    private SiteSettingService siteSettingService;
    /** 模拟「覆盖值里 musicMode=该值」；null 表示纯 yaml 默认（恒等合并） */
    private String overrideMusicMode;

    @BeforeEach
    void setUp() {
        siteConfigProp = new SiteConfigProp();
        siteSettingService = mock(SiteSettingService.class);
        when(siteSettingService.rawOverride()).thenReturn(null);
        // 单次注册、由字段驱动的合并答案：避免在 helper 里重复 when(...) 二次打桩——
        // 二次打桩会先执行旧的 thenAnswer（参数为 any() 对应的 null）而触发 NPE。
        when(siteSettingService.mergeInto(any())).thenAnswer(inv -> {
            PublicConfigDto base = inv.getArgument(0);
            if (overrideMusicMode != null) {
                base.getScreen().setMusicMode(overrideMusicMode);
            }
            return base;
        });

        service = new SitePublicConfigService();
        ReflectionTestUtils.setField(service, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(service, "siteSettingService", siteSettingService);
    }

    @Test
    @DisplayName("PublicScreen 一期新增字段默认值正确（transitionMs/background/backgroundColor/masterMute/歌单/video*）")
    void screenPhase1Defaults() {
        PublicConfigDto.Screen screen = service.effective().getScreen();
        assertThat(screen.getTransitionMs()).isEqualTo(1000);
        assertThat(screen.getBackground()).isEqualTo("stars");
        assertThat(screen.getBackgroundColor()).isEqualTo("#000000");
        assertThat(screen.getMusicMode()).isEqualTo("sequence");
        assertThat(screen.isMasterMute()).isFalse();
        assertThat(screen.getMusicPlaylist()).isEmpty();
        assertThat(screen.getVideoVolume()).isEqualTo(80);
        assertThat(screen.getVideoMode()).isEqualTo("full");
        assertThat(screen.getVideoLoopMode()).isEqualTo("one");
        assertThat(screen.isVideoAutoPause()).isTrue();
        assertThat(screen.isVideoPhotoYield()).isTrue();
        assertThat(screen.isVideoPauseRestore()).isTrue();
        assertThat(screen.isVideoPhotoPauseRestore()).isTrue();
        assertThat(screen.isVideoPauseEffect()).isTrue();
    }

    @Test
    @DisplayName("Cue 默认形状：空 list + 仪式四字段默认（silenceBullet=true）")
    void cueDefaults() {
        PublicConfigDto.Cue cue = service.effective().getCue();
        assertThat(cue).isNotNull();
        assertThat(cue.getList()).isEmpty();
        assertThat(cue.getCeremony()).isNotNull();
        assertThat(cue.getCeremony().getAnnounce()).isEmpty();
        assertThat(cue.getCeremony().isSilenceBullet()).isTrue();
        assertThat(cue.getCeremony().getMusicAction()).isEmpty();
        assertThat(cue.getCeremony().getBackground()).isEmpty();
    }

    @Test
    @DisplayName("musicMode 旧值归一：loop / order → sequence（合并之后做，覆盖值里的旧值也被抹平）")
    void musicMode_legacyNormalized() {
        assertThat(musicModeWithOverride("loop")).isEqualTo("sequence");
        assertThat(musicModeWithOverride("order")).isEqualTo("sequence");
        assertThat(musicModeWithOverride("LOOP")).isEqualTo("sequence");
    }

    @Test
    @DisplayName("musicMode 新值保留：single / random / once 不被归一；未知值回落 sequence")
    void musicMode_newValuesKept() {
        assertThat(musicModeWithOverride("single")).isEqualTo("single");
        assertThat(musicModeWithOverride("random")).isEqualTo("random");
        assertThat(musicModeWithOverride("once")).isEqualTo("once");
        assertThat(musicModeWithOverride("sequence")).isEqualTo("sequence");
        assertThat(musicModeWithOverride("nonsense")).isEqualTo("sequence");
    }

    /** 模拟「覆盖值里 musicMode=给定值」后，读取生效配置得到的归一结果 */
    private String musicModeWithOverride(String overrideMode) {
        this.overrideMusicMode = overrideMode;
        return service.effective().getScreen().getMusicMode();
    }
}
