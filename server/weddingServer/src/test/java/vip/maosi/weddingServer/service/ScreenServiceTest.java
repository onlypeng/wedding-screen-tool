package vip.maosi.weddingServer.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.dto.ScreenSnapshotDto;
import vip.maosi.weddingServer.util.JsonUtils;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * {@link ScreenService} 的「媒体起播 / 播完」单测。
 *
 * <p>覆盖三条最容易在真实婚礼上翻车、又最不容易被人工点出来的规则：
 * <ol>
 *   <li><b>就绪即起播</b>——改造后大屏只渲染快照，快照没有曲目就没有任何声音，
 *       所以服务端必须自己把配置里的歌单落进权威状态（否则「开机没背景音乐」）；</li>
 *   <li><b>播完由服务端自己判定</b>——曲目时长在上传时已入库（{@code media.duration_ms}），
 *       一块屏都不在线时歌单也要能自己走完，不能卡在最后一秒；</li>
 *   <li><b>「播完」幂等</b>——多块屏会几乎同时上报同一次结束，照单全收就会连跳两首。</li>
 * </ol>
 *
 * <p>测试手法：不 sleep、不用假时钟，而是直接改写快照里曲目的「定位时刻」
 * （{@code snapshot()} 返回活对象），等价于「已经播了 N 秒」；再显式调 {@code tick()}
 * 把时间推进显式化。这样断言完全确定，也不会让测试跑上几十秒。
 *
 * @author Alex（工程师，大屏服务）
 */
class ScreenServiceTest {

    private ScreenService service;
    /** 配置里的 screen 段：测试中途会改它（如关掉音乐开关），所以单独持有引用 */
    private PublicConfigDto.Screen screen;

    @BeforeEach
    void setUp() {
        service = new ScreenService();

        screen = new PublicConfigDto.Screen()
                .setMusicEnabled(true)
                .setMusicMode("sequence")
                .setMusicPlaylist(List.of(track(10, "第一首"), track(11, "第二首")));

        SitePublicConfigService configService = Mockito.mock(SitePublicConfigService.class);
        when(configService.effective()).thenReturn(new PublicConfigDto().setScreen(screen));

        MediaService mediaService = Mockito.mock(MediaService.class);
        when(mediaService.getById(10)).thenReturn(media(10, 30_000L));
        when(mediaService.getById(11)).thenReturn(media(11, 60_000L));
        when(mediaService.getById(21)).thenReturn(media(21, 20_000L));

        ReflectionTestUtils.setField(service, "sitePublicConfigService", configService);
        ReflectionTestUtils.setField(service, "mediaService", mediaService);
    }

    @Test
    @DisplayName("就绪即起播：配置开着音乐时，权威状态自动落一首歌单首曲，并带上库里查到的时长")
    void initializesMusicFromPlaylist() {
        ScreenSnapshotDto.Music m = service.snapshot().getMusic();

        assertThat(m.getUrl()).isEqualTo("/media/raw/10.mp3");
        assertThat(m.getName()).isEqualTo("第一首");
        assertThat(m.isPlaying()).isTrue();
        assertThat(m.getPlaylistIndex()).isZero();
        // 时长来自媒体库（media.duration_ms），不必等大屏上报
        assertThat(m.getDuration()).isEqualTo(30.0);
    }

    @Test
    @DisplayName("时间轴自推进：一块屏都不在线时，歌播完也会切下一首（不依赖任何上报）")
    void timelineAdvancesTrackWithoutAnyClient() {
        assertThat(service.snapshot().getMusic().getUrl()).isEqualTo("/media/raw/10.mp3");

        // 第 1 首 30 秒：把定位时刻拨到 33 秒前 = 已明显逾期（比「上报型」容差更严）
        rewindMusic(33_000L);
        service.tick();

        ScreenSnapshotDto.Music after = service.snapshot().getMusic();
        assertThat(after.getUrl()).isEqualTo("/media/raw/11.mp3");
        assertThat(after.getPlaylistIndex()).isEqualTo(1);
        assertThat(after.isPlaying()).isTrue();
        assertThat(after.getPosition()).isZero();
        // 换曲目必须同时换时长，否则控制台刻度会按上一首的长度画
        assertThat(after.getDuration()).isEqualTo(60.0);
    }

    @Test
    @DisplayName("多块屏同时上报「播完」只切一首（去重窗口 + 位置守卫）")
    void duplicateEndedReportsAdvanceOnlyOnce() {
        rewindMusic(29_000L); // 30 秒的曲子播到 29 秒：落在上报采纳容差内，是条真实上报

        service.onClientReport(musicEnded());
        assertThat(service.snapshot().getMusic().getUrl()).isEqualTo("/media/raw/11.mp3");

        // 紧接着第二块屏也报「播完」：必须被挡下，否则连跳两首
        service.onClientReport(musicEnded());
        ScreenSnapshotDto.Music m = service.snapshot().getMusic();
        assertThat(m.getUrl()).isEqualTo("/media/raw/11.mp3");
        assertThat(m.getPlaylistIndex()).isEqualTo(1);
    }

    @Test
    @DisplayName("迟到的重复「播完」也拦得住：位置守卫不靠时间窗（切片后播放头已归零）")
    void staleEndedReportRejectedByPositionGuard() {
        rewindMusic(29_000L);
        service.onClientReport(musicEnded());

        // 把去重窗口人为放过去，只留位置守卫这一道
        ReflectionTestUtils.setField(service, "lastMusicEndedAt", 0L);
        service.onClientReport(musicEnded());

        ScreenSnapshotDto.Music m = service.snapshot().getMusic();
        assertThat(m.getUrl()).isEqualTo("/media/raw/11.mp3");
        assertThat(m.getPlaylistIndex()).isEqualTo(1);
    }

    @Test
    @DisplayName("外链曲目（库里查不到时长）不自推进：宁可等上报，也不瞎切")
    void unknownDurationDoesNotSelfAdvance() {
        service.onMusicPush("https://example.com/other.mp3", "外链");
        rewindMusic(600_000L); // 哪怕拨到十分钟前
        service.tick();

        assertThat(service.snapshot().getMusic().getName()).isEqualTo("外链");
        assertThat(service.snapshot().getMusic().isStopped()).isFalse();
    }

    @Test
    @DisplayName("视频让位与恢复：推视频暂停音乐（记「是我让的位」），视频播完自动接回")
    void videoYieldThenRestore() {
        assertThat(service.snapshot().getMusic().isPlaying()).isTrue();

        service.onVideo("/media/raw/21.mp4", "full", "花絮", false, true, true);
        ScreenSnapshotDto.Video v = service.snapshot().getVideo();
        assertThat(v.isVisible()).isTrue();
        assertThat(v.isPlaying()).isTrue();
        assertThat(v.getDuration()).isEqualTo(20.0);
        // 让位：音乐暂停，并留下「是视频让的位」的记号
        assertThat(service.snapshot().getMusic().isPlaying()).isFalse();
        assertThat(service.snapshot().getMusic().isYieldedByVideo()).isTrue();

        // 20 秒的片子播到 22 秒 → 服务端自己收场
        service.snapshot().getVideo().setPositionedAt(System.currentTimeMillis() - 22_000L);
        service.tick();

        assertThat(service.snapshot().getVideo().isVisible()).isFalse();
        assertThat(service.snapshot().getMusic().isPlaying()).isTrue();
    }

    @Test
    @DisplayName("配置关掉背景音乐时权威状态同步停（否则控制台会显示一条没人听的进度条）")
    void disabledMusicStopsAuthority() {
        assertThat(service.snapshot().getMusic().isPlaying()).isTrue();

        screen.setMusicEnabled(false);

        assertThat(service.snapshot().getMusic().isPlaying()).isFalse();
    }

    @Test
    @DisplayName("过期上报带不偏权威状态：另一首曲子的上报（url 不符）一律忽略")
    void staleReportWithOtherUrlIsIgnored() {
        ScreenSnapshotDto.Music m = service.snapshot().getMusic();
        assertThat(m.getUrl()).isEqualTo("/media/raw/10.mp3");
        assertThat(m.getDuration()).isEqualTo(30.0);

        // 某块屏还没切过来、仍在放上一首（232 秒那首）：它上报的时长与播放头说的不是当前这首。
        // 修之前实测过：duration 会被改写成 232.05、播放头直接跳到片尾，然后来回拉锯。
        service.onClientReport(musicReport("/media/raw/999.mp3", 0L, 232.05, 232.05, true));

        ScreenSnapshotDto.Music after = service.snapshot().getMusic();
        assertThat(after.getUrl()).isEqualTo("/media/raw/10.mp3");
        assertThat(after.getDuration()).isEqualTo(30.0);
        assertThat(after.getPosition()).isZero();
    }

    @Test
    @DisplayName("同一首的过期上报（seq 不符）同样忽略：重播后旧播放头带不偏服务端")
    void staleReportWithOldSeqIsIgnored() {
        ScreenSnapshotDto.Music before = service.snapshot().getMusic();
        // 认领的是「服务端已经翻页之前的那个 seq」→ 过期
        service.onClientReport(musicReport(before.getUrl(), before.getSeq() - 1, 999.0, 999.0, true));

        assertThat(service.snapshot().getMusic().getPosition()).isZero();
    }

    @Test
    @DisplayName("自称「没在播」的上报不参与纠偏（自动播被拦 / 标签被冻结的屏只有这一条信息）")
    void notPlayingReportDoesNotCorrectDrift() {
        ScreenSnapshotDto.Music m = service.snapshot().getMusic();
        service.onClientReport(musicReport(m.getUrl(), m.getSeq(), 30.0, 30.0, false));

        assertThat(service.snapshot().getMusic().getPosition()).isZero();
    }

    @Test
    @DisplayName("正常上报仍然生效：认领了当前曲子且自称在播 → 按它纠偏（缓冲被拉开时拉回来）")
    void validReportStillCorrects() {
        ScreenSnapshotDto.Music m = service.snapshot().getMusic();
        // 服务端推算在 0 秒附近，屏上却停在 10 秒（缓冲卡住被拉开）
        service.onClientReport(musicReport(m.getUrl(), m.getSeq(), 10.0, 30.0, true));

        assertThat(service.snapshot().getMusic().getPosition()).isEqualTo(10.0);
    }

    // ------------------------------------------------------------------
    //  测试夹具
    // ------------------------------------------------------------------

    /** 造一条 code 17 的音乐上报：{@code url/seq} 是「认领自己说的是哪一份」，{@code playing} 是「我确实在播」 */
    private static ObjectNode musicReport(String url, long seq, double current,
                                          double duration, boolean playing) {
        ObjectNode music = JsonUtils.newObject();
        music.put("url", url);
        music.put("seq", seq);
        music.put("current", current);
        music.put("duration", duration);
        music.put("playing", playing);
        music.put("ts", System.currentTimeMillis());
        ObjectNode payload = JsonUtils.newObject();
        payload.set("music", music);
        return payload;
    }

    /** 把当前曲目的「定位时刻」拨到过去，等价于「已经播了 elapsedMs 毫秒」 */
    private void rewindMusic(long elapsedMs) {
        service.snapshot().getMusic().setPositionedAt(System.currentTimeMillis() - elapsedMs);
    }

    private static ObjectNode musicEnded() {
        ObjectNode payload = JsonUtils.newObject();
        payload.putObject("music").put("ended", true);
        return payload;
    }

    private static PublicConfigDto.Screen.Track track(int id, String name) {
        return new PublicConfigDto.Screen.Track()
                .setId(id)
                .setUrl("/media/raw/" + id + ".mp3")
                .setName(name);
    }

    private static Media media(int id, long durationMs) {
        Media m = new Media();
        m.setId(id);
        m.setDurationMs(durationMs);
        return m;
    }
}
