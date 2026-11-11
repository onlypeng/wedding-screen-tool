package vip.maosi.weddingServer.service.wx;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.json.JSONObject;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import vip.maosi.weddingServer.http.HttpClient;
import vip.maosi.weddingServer.meta.TokenProp;

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

@Slf4j
@Component
@EnableConfigurationProperties(TokenProp.class)
public class WeJsApiTicket {
    @Autowired
    WeAccessTokens weAccessTokens;

    /**
     * accessToken 有效期，默认 7000s
     */
    private volatile long expiresIn = 7000L;

    private volatile String ticket = "";

    /**
     * 锁分离（2026-11-05 修正）：
     * <ul>
     *   <li>{@code stateLock} —— 只保护「要不要发起刷新 / latch 是谁」这几行状态，**永不阻塞**；</li>
     *   <li>{@code refreshLock} —— 保护真正那次网络请求（`refreshTicket`），可能持续几十秒。</li>
     * </ul>
     *
     * <p><b>为什么必须分开</b>：早先两处都写 {@code synchronized (this)}，而
     * {@code refreshTicket()} 在微信接口不通时会阻塞几十秒 —— 期间任何请求进
     * {@code getTicket()} 都要**排队等这把锁**，2.5 秒的超时根本形同虚设。
     * 实测线上表现：`/wxconfig/getH5Config` 耗时 15.8s、76s（本该 ≤2.5s），
     * 请求线程全堵在监视器上，而日志里没有任何异常，只有一行超长的 access 记录。
     */
    private final Object stateLock = new Object();
    private final Object refreshLock = new Object();

    private CountDownLatch latch = null;

    /** 是否有一次刷新正在进行（避免并发重复刷新；也用于让后来者立刻返回） */
    private volatile boolean refreshing = false;

    /** 上次尝试刷新的时刻（失败节流：60 秒内只试一次） */
    private volatile long lastAttemptAt = 0L;

    public long getExpiresIn() {
        return expiresIn;
    }

    /**
     * 取当前的 jsapi_ticket。
     *
     * <p><b>★ 2026-11-05：把「等 60 秒」改成「等 2.5 秒 + 单飞 + 失败节流」。</b>
     *
     * <p>原来 ticket 为空时会 {@code latch.await(60s)}，而 {@code /wxconfig/getH5Config}
     * 是**每次进入邀请函都会请求一次**的接口（分享卡片 + 导航的 {@code wx.openLocation}）。
     * 微信接口抖一下或者网络不通，每次访问就挂住一个 Tomcat 线程 60 秒，
     * 几个人同时打开就能把线程池占满 —— 页面表现为「打开很慢 / 一直转」，
     * 而日志里只有一行正常的 access 记录，完全看不出在等微信。
     *
     * <p>现在：拿不到就**尽快返回空串**，前端（`wx.js`）会把 JS-SDK 标成不可用，
     * 导航退回「复制地址 / 去外部浏览器」，分享卡片退化成微信默认样式 —— 都是可接受的降级，
     * 而不是让请求线程陪着一起等。
     *
     * <p>★ 三条保证，缺一条就会退化成上面那种「挂住」：
     * <ol>
     *   <li><b>只在 stateLock 里改状态</b>，绝不在持锁期间做 I/O；</li>
     *   <li><b>只有发起刷新的那个线程等 2.5 秒</b>，后来者立刻返回空串
     *       （否则每个并发请求都要陪 2.5 秒，人一多就是另一种雪崩）；</li>
     *   <li>刷新**单飞**，且失败后 60 秒内不重试，避免把微信接口打成雪崩。</li>
     * </ol>
     */
    public String getTicket() {
        if (!ticket.isEmpty()) return ticket;

        CountDownLatch wait = null;
        synchronized (stateLock) {
            if (ticket.isEmpty() && !refreshing && canAttempt()) {
                refreshing = true;
                this.latch = new CountDownLatch(1);
                wait = this.latch;
                // 异步去刷：把请求线程从整段网络耗时里解放出来
                CompletableFuture.runAsync(this::refreshSafely);
            }
        }
        if (wait != null) {
            try {
                wait.await(2500L, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        return ticket;
    }

    /** 失败节流：60 秒内只尝试一次刷新，避免把微信接口打成雪崩 */
    private boolean canAttempt() {
        long now = System.currentTimeMillis();
        if (now - lastAttemptAt < 60_000L) return false;
        lastAttemptAt = now;
        return true;
    }

    /**
     * 刷新包装：无论成功失败都要把状态收回、把 latch 放掉 ——
     * 否则 {@code refreshing} 永远为 true，之后再也不会有新的刷新。
     */
    private void refreshSafely() {
        try {
            refreshTicket();
        } catch (Throwable t) {
            log.error("刷新 jsapi_ticket 时抛出异常", t);
        } finally {
            CountDownLatch l;
            synchronized (stateLock) {
                refreshing = false;
                l = this.latch;
                this.latch = null;
            }
            if (l != null) l.countDown();
        }
    }

    /**
     * 真正去换 ticket。只被 {@link #refreshSafely()} 与定时任务调用。
     *
     * <p>这里**不碰 latch / refreshing**（那些归 stateLock 管），只负责
     * 「请求 → 更新 ticket」。两把锁分开，慢请求就不会拖住取值的线程。
     */
    public String refreshTicket() {
        final var url = "https://api.weixin.qq.com/cgi-bin/ticket/getticket";
        final var params = Map.of(
                "access_token", weAccessTokens.getAccessToken(),
                "type", "jsapi"
        );
        var fresh = "";
        synchronized (refreshLock) {
            try {
                final String response = HttpClient.get().get(url, params);
                if (response != null) {
                    final var jo = new JSONObject(response);
                    if (!jo.has("errcode") || jo.getInt("errcode") == 0) {
                        fresh = jo.optString("ticket");
                        expiresIn = jo.getLong("expires_in");
                    } else {
                        // 40001=access_token 失效（多半是上一步根本没拿到）；48001=公众号未认证，
                        // 未认证号拿不到 jsapi_ticket —— 分享卡片会降级成「无标题无图」的裸链接
                        log.warn("微信获取 jsapi_ticket 失败：errcode={} errmsg={}",
                                jo.optInt("errcode"), jo.optString("errmsg"));
                    }
                }
            } catch (Exception e) {
                log.error("微信获取ticket失败", e);
            }
            // 只有拿到非空值才覆盖，避免一次抖动把可用 ticket 清空
            if (!fresh.isEmpty()) this.ticket = fresh;
        }
        // 与 accessToken 一致：只打长度，不把 ticket 本身落进日志（它等同凭证）
        log.info("微信获取ticket: " + (fresh.isEmpty() ? "（空，见上方 warn）" : fresh.length() + " 字符"));
        return this.ticket;
    }
}
