package vip.maosi.weddingServer.service;

import lombok.val;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;

import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 环节 / 仪式配置的**历史形状迁移**测试（docs/08 §4.2）。
 *
 * <p>覆盖三代形状：平铺字段 → 上一版四通道（{@code target + startAction/endAction}）→
 * 现在的五项（音乐/视频/图片/背景/公告 × 开始/结束）。
 *
 * <p>为什么值得单测：迁移写错的后果是「升级后设置悄悄失效」——不报错、不白屏，
 * 只是大屏不再按预期切。实测就踩过一次：仪式只迁了音乐/背景/公告，
 * 视频与图片的旧通道字段被静默丢掉。
 *
 * @author Alex（工程师，本轮模型收敛）
 */
class CueChannelMigrationTest {

    private SitePublicConfigService service;
    /** 模拟「site_setting 覆盖值里有这些内容」 */
    private Consumer<PublicConfigDto> override;

    @BeforeEach
    void setUp() {
        val siteConfigProp = new SiteConfigProp();
        val siteSettingService = mock(SiteSettingService.class);
        when(siteSettingService.rawOverride()).thenReturn(null);
        when(siteSettingService.mergeInto(any())).thenAnswer(inv -> {
            PublicConfigDto base = inv.getArgument(0);
            if (override != null) override.accept(base);
            return base;
        });

        service = new SitePublicConfigService();
        ReflectionTestUtils.setField(service, "siteConfigProp", siteConfigProp);
        ReflectionTestUtils.setField(service, "siteSettingService", siteSettingService);
    }

    private PublicConfigDto.Cue.Ceremony ceremony() {
        return service.effective().getCue().getCeremony();
    }

    @Test
    @DisplayName("仪式：上一版四通道的五个字段都要迁进新模型（含视频 / 图片，别只迁音乐背景公告）")
    void ceremony_migratesAllOldChannels() {
        override = base -> {
            val ch = base.getCue().getCeremony().getChannels();
            ch.getMusic().setStartAction("pause");
            ch.getVideo().setTarget("/media/raw/44.mp4");
            ch.getImage().setTarget("51");
            base.getCue().getCeremony().setBackground("snow");
        };

        val ch = ceremony().getChannels();
        assertThat(ch.getMusic().getStart().getMode()).isEqualTo("pause");
        assertThat(ch.getVideo().getStart().getMode()).isEqualTo("resource");
        assertThat(ch.getVideo().getStart().getTargets()).containsExactly("/media/raw/44.mp4");
        assertThat(ch.getImage().getStart().getMode()).isEqualTo("resource");
        assertThat(ch.getImage().getStart().getTargets()).containsExactly("51");
        assertThat(ch.getBackground().getStart().getTargets()).containsExactly("snow");
        // 仪式各项的结束档默认「恢复仪式前」
        assertThat(ch.getMusic().getEnd().getMode()).isEqualTo("restore");
        assertThat(ch.getImage().getEnd().getMode()).isEqualTo("restore");
    }

    @Test
    @DisplayName("仪式：更早的平铺字段（announce / musicAction）也迁进对应设置项")
    void ceremony_migratesFlatFields() {
        override = base -> base.getCue().getCeremony()
                .setAnnounce("请全体来宾起立")
                .setMusicAction("pause")
                .setBackground("hearts");

        val ch = ceremony().getChannels();
        assertThat(ch.getAnnounce().getStart().getMode()).isEqualTo("resource");
        assertThat(ch.getAnnounce().getStart().getTargets()).containsExactly("请全体来宾起立");
        assertThat(ch.getMusic().getStart().getMode()).isEqualTo("pause");
        assertThat(ch.getBackground().getStart().getTargets()).containsExactly("hearts");
    }

    @Test
    @DisplayName("已迁移过就不再从旧字段搬 —— 显式选「不干预」不会被库里的旧值顶成「暂停」")
    void alreadyMigrated_legacyIsIgnored() {
        override = base -> {
            val ceremony = base.getCue().getCeremony();
            // 新模型已经配过内容（图片选了资源）→ 整份认定为「已迁移」
            ceremony.getChannels().getImage().getStart()
                    .setMode("resource").setTargets(new java.util.ArrayList<>(java.util.List.of("53")));
            // 库里残着的旧字段：如果不加闸，音乐会被它顶成 pause
            ceremony.setMusicAction("pause");
            ceremony.setBackground("snow");
        };

        val ch = ceremony().getChannels();
        assertThat(ch.getMusic().getStart().getMode()).isEmpty();
        assertThat(ch.getBackground().getStart().getTargets()).isEmpty();
        assertThat(ch.getImage().getStart().getTargets()).containsExactly("53");
    }

    @Test
    @DisplayName("环节：平铺字段（musicId / imageUrls / videoUrl / background / announce）全部迁进五项")
    void cueItem_migratesFlatFields() {
        override = base -> {
            val item = new PublicConfigDto.Cue.Item().setId("ring").setName("交换戒指")
                    .setAnnounce("请交换戒指");
            item.setMusicId(7);
            item.setImageUrls(new java.util.ArrayList<>(java.util.List.of("/image/raw/53", "/image/raw/52")));
            item.setVideoUrl("/media/raw/44.mp4");
            item.setVideoName("开场片");
            item.setBackground("petals");
            base.getCue().setList(new java.util.ArrayList<>(java.util.List.of(item)));
        };

        val item = service.effective().getCue().getList().get(0);
        val ch = item.getChannels();
        assertThat(ch.getMusic().getStart().getTargets()).containsExactly("7");
        assertThat(ch.getImage().getStart().getTargets()).containsExactly("53", "52");
        assertThat(ch.getVideo().getStart().getTargets()).containsExactly("/media/raw/44.mp4");
        assertThat(ch.getBackground().getStart().getTargets()).containsExactly("petals");
        assertThat(ch.getAnnounce().getStart().getTargets()).containsExactly("请交换戒指");
        // 环节不提供「恢复」档：结束档保持「不干预」
        assertThat(ch.getMusic().getEnd().getMode()).isEmpty();
    }
}
