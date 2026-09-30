package vip.maosi.weddingServer.service;

import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;

/**
 * 弹幕发送预校验（docs/01 P2-1：「长度 / 频率」限制不能只在客户端做）。
 *
 * <p>客户端（小程序）不理会校验就能绕过，故服务端必须兜底强制两道闸：
 * <ul>
 *     <li><b>长度</b>：单条正文不超过 {@link #MAX_LENGTH} 字（{@code bullet.text} 列宽 255，
 *         取 60 更贴合现场屏幅）；</li>
 *     <li><b>频率</b>：同一用户（openid）相邻两次发送间隔不小于 {@link #MIN_INTERVAL_MS}，
 *         防连点刷屏。限流<b>按用户</b>而非全局——全局限流会误伤现场其他宾客。</li>
 * </ul>
 *
 * <p><b>零新增依赖</b>：无 Redis，用进程内 {@link ConcurrentHashMap} 记录每人最后发送时刻；
 * 超过容量阈值 {@link #CLEANUP_THRESHOLD} 时按 TTL 惰性清理过期项，保证内存有界不会无限增长。
 *
 * <p>成功码恒为 200 的约定不变：这里只返回业务错误码（{@link #CODE_TOO_LONG} /
 * {@link #CODE_TOO_FAST}），调用方用 {@code RGenerator.resCustom} 组装 {@code ResEntity}。
 *
 * @author Alex（工程师，F3 P2-1）
 */
@Component
public class BulletSendGuard {

    /** 单条弹幕最大字数（DB 列宽 255，现场屏幅取 60）。 */
    public static final int MAX_LENGTH = 60;

    /** 同一用户两次发送的最小间隔（毫秒），对齐参考实现 2 秒。 */
    public static final long MIN_INTERVAL_MS = 2000L;

    /** 长度超限错误码（成功码恒 200 的约定不变，失败走非 200）。 */
    public static final int CODE_TOO_LONG = -6;

    /** 发送过频错误码。 */
    public static final int CODE_TOO_FAST = -7;

    /** 记录项存活时长：超过此时长未再发送即可清理（毫秒）。 */
    private static final long ENTRY_TTL_MS = 10 * 60 * 1000L;

    /** 台账容量阈值：超过即触发一次过期清理，保证内存有界。 */
    private static final int CLEANUP_THRESHOLD = 4096;

    /** openid → 最后一次成功发送的时刻（毫秒）。 */
    private final Map<String, Long> lastSendAt = new ConcurrentHashMap<>();

    /** 时钟（可注入，便于单测注入合成时钟、免 sleep）。 */
    private LongSupplier clock = System::currentTimeMillis;

    /**
     * 预校验一条待发弹幕（长度 + 频率）。
     *
     * @param openid 发送者身份（限流键）；为 {@code null} 时跳过频率判定
     * @param text   正文
     * @return {@code null} 表示放行；否则为可直接展示给用户的失败结果
     */
    public Rejection check(String openid, String text) {
        if (text != null && text.length() > MAX_LENGTH) {
            return new Rejection(CODE_TOO_LONG, "内容最多 " + MAX_LENGTH + " 字");
        }
        Long last = openid == null ? null : lastSendAt.get(openid);
        if (last != null && clock.getAsLong() - last < MIN_INTERVAL_MS) {
            return new Rejection(CODE_TOO_FAST, "发得太快啦，歇一下~");
        }
        return null;
    }

    /**
     * 记一次成功发送（放行且落库成功后调用）。
     *
     * @param openid 发送者身份
     */
    public void markSent(String openid) {
        if (openid == null) return;
        long now = clock.getAsLong();
        lastSendAt.put(openid, now);
        maybeCleanup(now);
    }

    /** 台账超过阈值时清掉过期项，保证内存有界。 */
    private void maybeCleanup(long now) {
        if (lastSendAt.size() <= CLEANUP_THRESHOLD) return;
        lastSendAt.entrySet().removeIf(entry -> now - entry.getValue() > ENTRY_TTL_MS);
    }

    // ------------------------------------------------------------------
    //  测试钩子（生产代码不调用）
    // ------------------------------------------------------------------

    /** 单测：注入合成时钟（传 {@code null} 回落系统时钟）。 */
    public void setClock(LongSupplier clock) {
        this.clock = clock == null ? System::currentTimeMillis : clock;
    }

    /** 单测：清空台账。 */
    public void reset() {
        lastSendAt.clear();
    }

    /** 校验不通过的结果：业务错误码 + 可读提示。 */
    public static final class Rejection {
        private final int code;
        private final String message;

        Rejection(int code, String message) {
            this.code = code;
            this.message = message;
        }

        public int code() {
            return code;
        }

        public String message() {
            return message;
        }
    }
}
