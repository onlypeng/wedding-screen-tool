package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * {@link ScreenClockService} 生命周期三态单测（docs/08 §8.3 SC3-BE-1）。
 *
 * <p>用包可见的合成时钟（{@code currentLifecycle(long)} + {@code markConsumerAt}）驱动状态跃变，
 * <b>不 sleep</b>，断言完全确定。覆盖：从未有消费者 → IDLE；宽限期内 → ACTIVE；
 * 超宽限期 → IDLE；IDLE 超窗 → FROZEN；大屏在线 → 恒 ACTIVE；{@code keepAwake} 复位。
 *
 * @author Alex（工程师，SC3-BE-1）
 */
class ScreenClockServiceTest {

    @Test
    @DisplayName("从未有消费者（空场 / 刚启动）→ IDLE（在等人来，不是坏了）")
    void neverHadConsumer_isIdle() {
        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        // 未 markConsumerAt：lastConsumerAt = 0
        assertThat(clock.currentLifecycle(50_000L)).isEqualTo(ScreenClockService.IDLE);
    }

    @Test
    @DisplayName("有消费者后：宽限期内 ACTIVE → 超宽限期 IDLE → 超冻结窗 FROZEN（边界逐点验）")
    void graceThenIdleThenFrozen() {
        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        long base = 10_000L;
        clock.markConsumerAt(base);

        // 同一时刻：idle = 0 ≤ grace → ACTIVE
        assertThat(clock.currentLifecycle(base)).isEqualTo(ScreenClockService.ACTIVE);
        // 恰好等于宽限期：仍 ACTIVE（边界含）
        assertThat(clock.currentLifecycle(base + 1000L)).isEqualTo(ScreenClockService.ACTIVE);
        // 超宽限期 1ms：IDLE
        assertThat(clock.currentLifecycle(base + 1001L)).isEqualTo(ScreenClockService.IDLE);
        // IDLE 恰好走满冻结窗：仍 IDLE（边界含）
        assertThat(clock.currentLifecycle(base + 1000L + 2000L)).isEqualTo(ScreenClockService.IDLE);
        // 再超 1ms：FROZEN
        assertThat(clock.currentLifecycle(base + 1000L + 2000L + 1L)).isEqualTo(ScreenClockService.FROZEN);
    }

    @Test
    @DisplayName("大屏在线（WEDDING_SHOW 有连接）→ 恒 ACTIVE，即便从未有过控制台消费者")
    void onlineScreens_forceActive() {
        SessionManagerUtils sessions = Mockito.mock(SessionManagerUtils.class);
        when(sessions.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(3);

        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        ReflectionTestUtils.setField(clock, "sessionManagerUtils", sessions);

        // lastConsumerAt 仍为 0，但只要有大屏在线就必须 ACTIVE
        assertThat(clock.currentLifecycle(99_999L)).isEqualTo(ScreenClockService.ACTIVE);
        // 且读状态本身会续期（idleMillis 变为 0 附近，不再是 -1）
        assertThat(clock.idleMillis()).isGreaterThanOrEqualTo(0L);
    }

    @Test
    @DisplayName("管理台控制台在线（ADMIN_WATCH）→ ACTIVE：打开大屏控制不该显示『已停摆』")
    void adminWatch_countsAsConsumer() {
        SessionManagerUtils sessions = Mockito.mock(SessionManagerUtils.class);
        when(sessions.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(0);
        when(sessions.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(1);

        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        ReflectionTestUtils.setField(clock, "sessionManagerUtils", sessions);

        // 即便现场一台屏都没开、且从未有过消费者：控制台开着就是 ACTIVE
        assertThat(clock.currentLifecycle(50_000L)).isEqualTo(ScreenClockService.ACTIVE);
        assertThat(clock.idleMillis()).isGreaterThanOrEqualTo(0L);

        // 控制台 Tab 切走 → 超宽限期后照旧回落 IDLE（省资源语义不丢）
        when(sessions.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(0);
        assertThat(clock.currentLifecycle(50_000L + 1_001L)).isEqualTo(ScreenClockService.IDLE);
    }

    @Test
    @DisplayName("预览窗在线（SCREEN_PREVIEW）不算消费者 → 仍 IDLE（开个后台页面不该顶成 ACTIVE）")
    void previewSession_isNotConsumer() {
        SessionManagerUtils sessions = Mockito.mock(SessionManagerUtils.class);
        when(sessions.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(0);
        when(sessions.onlineCount(SessionKeys.ADMIN_WATCH.name())).thenReturn(0);
        when(sessions.onlineCount(SessionKeys.SCREEN_PREVIEW.name())).thenReturn(2);

        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        ReflectionTestUtils.setField(clock, "sessionManagerUtils", sessions);

        assertThat(clock.currentLifecycle(50_000L)).isEqualTo(ScreenClockService.IDLE);
    }

    @Test
    @DisplayName("keepAwake 把已 IDLE 的控制器拉回 ACTIVE（管理台轮询 / 大屏上行续期）")
    void keepAwake_resumesFromIdle() {
        SessionManagerUtils sessions = Mockito.mock(SessionManagerUtils.class);
        when(sessions.onlineCount(SessionKeys.WEDDING_SHOW.name())).thenReturn(0);

        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        ReflectionTestUtils.setField(clock, "sessionManagerUtils", sessions);

        clock.markConsumerAt(System.currentTimeMillis() - 60_000L);
        assertThat(clock.currentLifecycle()).isEqualTo(ScreenClockService.FROZEN);

        clock.keepAwake();
        assertThat(clock.currentLifecycle()).isEqualTo(ScreenClockService.ACTIVE);
    }

    @Test
    @DisplayName("无会话协作（未装配 SessionManagerUtils）时按「无大屏」处理，不抛异常")
    void noSessionManager_isNullSafe() {
        ScreenClockService clock = new ScreenClockService();
        clock.setWindows(1000L, 2000L);
        assertThat(clock.currentLifecycle(1L)).isEqualTo(ScreenClockService.IDLE);
        assertThat(clock.idleMillis()).isEqualTo(-1L);
    }
}
