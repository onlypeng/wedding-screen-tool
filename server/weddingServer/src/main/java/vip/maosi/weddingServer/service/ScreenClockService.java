package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.concurrent.atomic.AtomicLong;

/**
 * 大屏控制器生命周期（docs/08 §8.3 SC3-BE-1，<b>轻量实现</b>）。
 *
 * <p>参考实现 {@code ScreenClockService} 是一个 1900+ 行的「大屏时钟 + 虚拟播放头 +
 * 媒体指挥」重型子系统；worktree 明确<b>不引入该复杂度</b>——现场照片墙的节拍本就在
 * 大屏浏览器里（{@code ImagesCarousel} 本地计时），服务端无需另起一口「钟」。本类只保留
 * 三期真正需要的一件事：<b>按「有没有人在看」推导控制台生命周期</b>，供状态带区分
 * 「省资源（IDLE）」与「出故障」。
 *
 * <h3>三态（ACTIVE / IDLE / FROZEN）</h3>
 * <ul>
 *     <li><b>ACTIVE</b>：有现场大屏在线（{@code WEDDING_SHOW} 有连接），或管理台控制台
 *         正在观察（{@code ADMIN_WATCH} 有连接）/ 正在轮询（{@code /live-state} 心跳），
 *         或距最后一次消费者活动仍在宽限期内；</li>
 *     <li><b>IDLE</b>：无任何消费者、且已超过宽限期 {@link #graceMs}——控制器停摆省资源，
 *         现场静止在照片墙第 {@code photoIndex+1} 张，人来（大屏重连 / 管理台刷新）即续；</li>
 *     <li><b>FROZEN</b>：IDLE 持续超过 {@link #frozenAfterMs}（默认 24 小时，深夜 / 非婚期），
 *         语义与 IDLE 相同，只是允许后续回收日志与临时对象。</li>
 * </ul>
 *
 * <h3>为什么不用后台线程</h3>
 * <p>参考实现用「每 5 秒一次状态巡检」。worktree 的状态是被<b>拉取</b>的
 * （管理台轮询 {@code status} / {@code live-state}，控制动作后推 code 20），
 * 因此每次 {@link #currentLifecycle()} 调用时<b>顺带</b>推算即可——零定时器、零线程，
 * 真正的「轻量」。判定窗口通过 {@link #graceMs}/{@link #frozenAfterMs} 暴露成可配置项
 * （{@code SITE_SCREEN_GRACE_MS} / {@code SITE_SCREEN_FROZEN_MS}），便于现场调参与自测。
 *
 * <h3>消费判定（可复用现有轮询，无需订阅管理）</h3>
 * <p>{@link #keepAwake()} 由 {@code GET /admin/api/screen/live-state} 每次被调用时触发
 * （控制台 1 秒轮询 = 「有人在看」 = 续期）；{@link #currentLifecycle()} 在检测到大屏在线时
 * 也自我续期。{@code GET /screen/status} 是纯快照读取、<b>不</b>续期（否则一个探针请求就能
 * 把 IDLE 永久顶成 ACTIVE，永远看不到省资源态）。
 *
 * @author Alex（工程师，SC3-BE-1）
 */
@Slf4j
@Component
public class ScreenClockService {

    /** 生命周期字面量（避免各处硬编码字符串漂移） */
    public static final String ACTIVE = "ACTIVE";
    public static final String IDLE = "IDLE";
    public static final String FROZEN = "FROZEN";

    /** 无消费者起算的宽限期（毫秒）：现场最常见的动作是「刷新大屏」/「换个浏览器」，
     *  刷新出现几秒空档不该让控制台误报停摆。默认照参考实现 15 秒。 */
    @Value("${SITE_SCREEN_GRACE_MS:15000}")
    private long graceMs = 15_000L;

    /** 进入 IDLE 后持续多久进 FROZEN（毫秒）：默认 24 小时（照参考实现）。 */
    @Value("${SITE_SCREEN_FROZEN_MS:86400000}")
    private long frozenAfterMs = 24L * 60 * 60 * 1000;

    /**
     * 会话管理：仅用于读「现场大屏在线台数」。可空（单测 standalone 场景不装配），
     * 为空时视为「没有大屏消费者」。
     */
    @Autowired(required = false)
    private SessionManagerUtils sessionManagerUtils;

    /**
     * 最后一次「有消费者」的时刻（毫秒）。{@code 0} = 应用启动至今从未有过消费者。
     * 用 {@link AtomicLong} 整值替换，无 CAS 竞争问题。
     */
    private final AtomicLong lastConsumerAt = new AtomicLong(0L);

    /**
     * 当前生命周期（读快照时调用）。
     *
     * @return {@link #ACTIVE} / {@link #IDLE} / {@link #FROZEN}
     */
    public String currentLifecycle() {
        return currentLifecycle(System.currentTimeMillis());
    }

    /**
     * 以指定时刻推算生命周期（包可见，供单测注入合成时钟，免 sleep）。
     *
     * @param now 当前时刻（毫秒）
     */
    String currentLifecycle(long now) {
        // 有人在消费 = 最硬的信号（每次读状态都顺带续期）
        if (hasConsumer()) {
            lastConsumerAt.set(now);
            return ACTIVE;
        }
        long last = lastConsumerAt.get();
        // 从未有过消费者（刚启动 / 空场）：直接 IDLE——不是「坏了」，而是「在等人来」
        if (last == 0L) return IDLE;
        long idle = now - last;
        if (idle <= graceMs) return ACTIVE;               // 宽限期内仍视为活跃
        long idleDuration = idle - graceMs;                // 已处于 IDLE 的时长
        if (idleDuration <= frozenAfterMs) return IDLE;
        return FROZEN;
    }

    /**
     * 续期「有消费者」。由控制台 {@code /live-state} 轮询（1 秒一次）与大屏上行调用。
     *
     * <p>幂等、无副作用；调用即把「最后活跃时刻」置为现在，从而把 IDLE/FROZEN 拉回 ACTIVE。
     */
    public void keepAwake() {
        lastConsumerAt.set(System.currentTimeMillis());
    }

    /** 距最后一次消费者活动过了多少毫秒（{@code -1} = 从未有过消费者）。供日志 / 排查。 */
    public long idleMillis() {
        long last = lastConsumerAt.get();
        return last == 0L ? -1L : System.currentTimeMillis() - last;
    }

    private int onlineScreens() {
        return sessionManagerUtils == null ? 0 : sessionManagerUtils.onlineCount(SessionKeys.WEDDING_SHOW.name());
    }

    /**
     * 是否「有人在消费控制器」：现场大屏在线，<b>或</b>管理台控制台正在观察。
     *
     * <p><b>管理台控制台（{@code ADMIN_WATCH}）必须算消费者</b>——它是一条真实的 WS 观察会话
     * （{@code /ws/weddingShow?role=admin}），只在「大屏控制 Tab 挂载」时存在。司仪/工作人员
     * 正盯着控制台调音、切照片、发弹幕，这当然不是「停摆」；而此前只认现场大屏
     * （{@link #onlineScreens()}）+ 只在轮询降级时才 {@link #keepAwake()}，于是
     * 「打开大屏控制、现场还没开屏」时控制器<b>一进来就显示『已停摆』</b>，
     * 看着像故障、其实只是「现场屏还没开」——控制台自己反而不被承认。
     *
     * <p>为什么可以信它：管理台 WS 每 20s 一次心跳上行，而 {@code onlineCount} 的活连接窗口是
     * 120s，只要 Tab 还开着它就一直在数里；Tab 一切走会话即注销，15s 宽限期后自然回落 IDLE。
     *
     * <p><b>预览窗（{@code SCREEN_PREVIEW}）依然不算</b>：它是本机镜像（与管理台同一台机器），
     * 承认它等于「开个后台页面就把停摆态顶成 ACTIVE」，IDLE 的省资源语义就没了。
     */
    private boolean hasConsumer() {
        if (sessionManagerUtils == null) return false;
        return onlineScreens() > 0
                || sessionManagerUtils.onlineCount(SessionKeys.ADMIN_WATCH.name()) > 0;
    }

    // ------------------------------------------------------------------
    //  测试钩子（包可见；生产代码不调用）
    // ------------------------------------------------------------------

    /** 单测：注入合成时钟的「最后活跃时刻」。 */
    public void markConsumerAt(long atMillis) {
        lastConsumerAt.set(atMillis);
    }

    /** 单测：覆盖判定窗口（避免 sleep 到 15s / 24h）。 */
    public void setWindows(long graceMs, long frozenAfterMs) {
        this.graceMs = Math.max(0L, graceMs);
        this.frozenAfterMs = Math.max(0L, frozenAfterMs);
    }
}
