package vip.maosi.weddingServer.meta;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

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
        });
    }
}
