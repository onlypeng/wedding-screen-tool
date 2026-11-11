package vip.maosi.weddingServer.meta;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.SiteSetting;
import vip.maosi.weddingServer.service.SiteSettingService;

import java.util.Date;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNoException;

/**
 * {@link SiteRuntimeState} 运行态语义测试（docs/06 PORT-BE-1 验收项：
 * persist/loadFromDb v2；standalone 下无持久层，persist 静默跳过）。
 *
 * @author Alex（工程师，移植）
 */
class SiteRuntimeStateTest {

    @Test
    @DisplayName("弹幕开关默认开放；切换后内存态立即可读")
    void bulletSwitch_defaultsAndToggle() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThat(state.isBulletEnabled()).isTrue();
        assertThat(state.setBulletEnabled(false)).isFalse();
        assertThat(state.isBulletEnabled()).isFalse();
        assertThat(state.setBulletEnabled(true)).isTrue();
    }

    @Test
    @DisplayName("公告：空串表示关闭；写空串清空")
    void announce_semantics() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThat(state.getAnnounce()).isEmpty();
        state.setAnnounce("欢迎各位来宾");
        assertThat(state.getAnnounce()).isEqualTo("欢迎各位来宾");
        state.setAnnounce(null); // null 防御为空串
        assertThat(state.getAnnounce()).isEmpty();
    }

    @Test
    @DisplayName("中奖名单：非空即 winnersShowing=true；空串关闭")
    void winners_semantics() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThat(state.isWinnersShowing()).isFalse();
        state.setWinners("[{\"userName\":\"张三\",\"prizeName\":\"一等奖\"}]");
        assertThat(state.isWinnersShowing()).isTrue();
        assertThat(state.getWinners()).contains("张三");
        state.setWinners("");
        assertThat(state.isWinnersShowing()).isFalse();
    }

    @Test
    @DisplayName("实时字段（进度 / 音乐 / 视频 / 缓存）纯内存：null 防御为空串")
    void live_fields_stayInMemory() {
        SiteRuntimeState state = new SiteRuntimeState();
        state.setScreenProgress("{\"index\":3}");
        state.setScreenMusicState("{\"position\":12}");
        state.setScreenVideoState("");
        state.setCacheState(null);
        assertThat(state.getScreenProgress()).isEqualTo("{\"index\":3}");
        assertThat(state.getScreenMusicState()).isEqualTo("{\"position\":12}");
        assertThat(state.getScreenVideoState()).isEmpty();
        assertThat(state.getCacheState()).isEmpty();
    }

    @Test
    @DisplayName("无持久层（standalone 单测）时 persist 静默跳过，不抛异常")
    void persist_withoutPersistenceLayer_shouldNotThrow() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThatNoException().isThrownBy(() -> {
            state.setBulletEnabled(false);
            state.setAnnounce("x");
            state.setWinners("[]");
            state.setShakeEnabled(false);
        });
    }

    // ------------------------------------------------------------------
    //  摇一摇现场开关（第二轮新增的运行态开关）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("摇一摇现场开关：默认开放，切换后内存态立即可读（与弹幕开关同构）")
    void shakeSwitch_defaultsAndToggle() {
        SiteRuntimeState state = new SiteRuntimeState();
        assertThat(state.isShakeEnabled()).isTrue();
        assertThat(state.setShakeEnabled(false)).isFalse();
        assertThat(state.isShakeEnabled()).isFalse();
        assertThat(state.setShakeEnabled(true)).isTrue();
    }

    @Test
    @DisplayName("现场开关要能跨重启：写进 site_setting 之后，新实例能读回来")
    void shakeSwitch_survivesReload() {
        SiteSettingService settings = Mockito.mock(SiteSettingService.class);
        AtomicReference<SiteSetting> stored = new AtomicReference<>();
        Mockito.doAnswer(inv -> {
            stored.set((SiteSetting) inv.getArgument(0));
            return true;
        }).when(settings).saveOrUpdate(Mockito.any(SiteSetting.class));
        Mockito.when(settings.getById(SiteRuntimeState.RUNTIME_KEY)).thenAnswer(inv -> stored.get());

        SiteRuntimeState before = new SiteRuntimeState();
        ReflectionTestUtils.setField(before, "siteSettingService", settings);
        before.setShakeEnabled(false);

        assertThat(stored.get()).isNotNull();
        assertThat(stored.get().getSettingValue()).contains("\"shakeEnabled\":false");

        // 「重启」：新实例从同一行恢复
        SiteRuntimeState after = new SiteRuntimeState();
        ReflectionTestUtils.setField(after, "siteSettingService", settings);
        after.loadFromDb();
        assertThat(after.isShakeEnabled()).isFalse();
    }

    @Test
    @DisplayName("老库（运行时行里没有 shakeEnabled 键）恢复后沿用配置播种值，不能自己变成 false")
    void loadFromDb_oldRowWithoutShakeKey_keepsSeededValue() {
        SiteRuntimeState state = new SiteRuntimeState();
        // 配置里摇一摇是开的 ⇒ 播种值 true（initFromConfig 是 @Autowired setter，这里手动调）
        state.initFromConfig(new SiteConfigProp());

        SiteSettingService settings = Mockito.mock(SiteSettingService.class);
        Mockito.when(settings.getById(SiteRuntimeState.RUNTIME_KEY)).thenReturn(new SiteSetting(
                SiteRuntimeState.RUNTIME_KEY,
                "{\"version\":2,\"intent\":{\"bulletEnabled\":false,\"announce\":\"\",\"winners\":\"\"}}",
                new Date()));
        ReflectionTestUtils.setField(state, "siteSettingService", settings);

        state.loadFromDb();

        assertThat(state.isBulletEnabled()).isFalse(); // 老字段照常恢复
        // applyIntent 里若把缺失键默认成 false，老库升级后摇一摇就会「自己关掉」——
        // 这是最难查的一类回归：没人动过开关，功能却没了
        assertThat(state.isShakeEnabled()).isTrue();
        // 同理：老库没有 shakeManual 键，必须沿用默认的「自动循环」，
        // 不能悄悄把现场切成手动（司仪不知道要按按钮，宾客只看到榜单不动）
        assertThat(state.isShakeManual()).isFalse();
    }

    @Test
    @DisplayName("开轮模式：默认自动循环；切手动后内存态立即可读，且能跨重启")
    void shakeManual_defaultsToAutoAndSurvivesReload() {
        SiteSettingService settings = Mockito.mock(SiteSettingService.class);
        AtomicReference<SiteSetting> stored = new AtomicReference<>();
        Mockito.doAnswer(inv -> {
            stored.set((SiteSetting) inv.getArgument(0));
            return true;
        }).when(settings).saveOrUpdate(Mockito.any(SiteSetting.class));
        Mockito.when(settings.getById(SiteRuntimeState.RUNTIME_KEY)).thenAnswer(inv -> stored.get());

        SiteRuntimeState before = new SiteRuntimeState();
        ReflectionTestUtils.setField(before, "siteSettingService", settings);

        // 默认自动：改成默认手动会让已部署的现场「突然不自动开轮」
        assertThat(before.isShakeManual()).isFalse();
        assertThat(before.setShakeManual(true)).isTrue();
        assertThat(stored.get().getSettingValue()).contains("\"shakeManual\":true");

        SiteRuntimeState after = new SiteRuntimeState();
        ReflectionTestUtils.setField(after, "siteSettingService", settings);
        after.loadFromDb();
        assertThat(after.isShakeManual()).isTrue();
        // 两个开关各自独立：切手动不该动「现在能不能摇」
        assertThat(after.isShakeEnabled()).isTrue();
    }
}
