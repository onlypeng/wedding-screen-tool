package vip.maosi.weddingServer.util;

import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.tuple.Pair;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Slf4j
@Component
public class SessionManagerUtils {

    /** 单会话键下的最大连接数（防 OOM） */
    private static final int MAX_SESSIONS_PER_KEY = 10000;

    /**
     * 「这块屏还活着」的判定窗口（毫秒）。
     *
     * <p>屏每 20 秒发一次心跳上行（前台；后台标签会被浏览器节流到分钟级），窗口留足余量，
     * 免得把「活着但一时没说话」的屏判成离线。反过来，掉线的屏不会自己注销——
     * 超过这个窗口仍无任何上行，就不该再计入在线台数了。
     */
    private static final long LIVE_WINDOW_MS = 120_000L;

    /**
     * 会话 → 最近一次「听到它说话」的时刻（epoch 毫秒）。
     *
     * <p><b>只由上行刷新，我们自己的广播刷新不了它。</b>这一点是关键：否则「一直在给它发消息」
     * 就等于「它一直活着」，掉线的屏永远出不了在线列表（实测过——连容器的空闲超时都会被
     * 写操作一直顶掉，180 秒都收不掉一个幽灵）。
     */
    private final Map<WebSocketSession, Long> lastSeenAt = new ConcurrentHashMap<>();

    /**
     * 会话表。
     *
     * <p>用 {@link ConcurrentHashMap}：写入既来自 WS 回调线程（建立 / 断开），也来自
     * <b>投递失败时的清理</b>（任意业务线程、定时任务）。普通 HashMap 的并发 put
     * 可能损坏内部结构（链表成环），这类故障表现为「偶发地谁的消息都收不到」，极难排查。
     */
    private final Map<String, Set<WebSocketSession>> sessionMap = new ConcurrentHashMap<>();

    public Pair<Integer, String> addSession(String key, WebSocketSession session) {
        if (StringUtils.isEmpty(key)) return Pair.of(-1, "key不能为空");
        val sessions = sessionMap.computeIfAbsent(key,
                k -> Collections.synchronizedSet(new LimitedLinkedHashSet<>(MAX_SESSIONS_PER_KEY)));
        synchronized (sessions) {
            sessions.add(session);
        }
        // 刚连上就先按「活着」算：此时还没说话，但不能立刻被当成幽灵
        lastSeenAt.put(session, System.currentTimeMillis());
        return Pair.of(0, "保存成功");
    }

    public Pair<Integer, String> removeSession(String key, WebSocketSession session) {
        if (StringUtils.isEmpty(key)) return Pair.of(-1, "key不能为空");
        return dropSession(key, session) ? Pair.of(0, "删除成功") : Pair.of(-1, "sessions为空");
    }

    /**
     * 把一个连接从会话表里摘掉，并静默关闭它（断开回调与「投递失败判定死亡」共用）。
     *
     * <p>集合空了就把整个键也移除：否则 {@link #onlineCount} 会保留一个「在线 0」的空壳键，
     * 而 {@code ScreenController#broadcast} 把「键存在」当作「有大屏在线」，
     * 于是控制台会提示「已推送（1 台大屏）」而现场其实一台都没有。
     */
    private boolean dropSession(String key, WebSocketSession session) {
        val sessions = sessionMap.get(key);
        if (sessions == null) return false;
        synchronized (sessions) {
            sessions.remove(session);
            if (sessions.isEmpty()) {
                sessionMap.remove(key, sessions);
            }
        }
        lastSeenAt.remove(session);
        try {
            // 死连接留在内核里会一直占着 fd（现场几十台平板反复掉线时不是小事）；
            // 已经关掉的再关一次是安全的空操作
            if (session.isOpen()) session.close();
        } catch (Exception e) {
            log.debug("[会话] 关闭连接失败（忽略）：{}", e.getMessage());
        }
        return true;
    }

    /**
     * 向某会话键下的所有连接广播。
     *
     * <p><b>大屏广播会同时投递给预览窗</b>：预览窗（{@link SessionKeys#SCREEN_PREVIEW}）与大屏
     * 跑同一份页面代码，必须实时镜像现场指令（否则管理台预览是「死」的）。
     *
     * <p>由「预览即真身」（docs/08-architecture-screen-console.md）拆出独立 PREVIEW 会话后，
     * 补投递是<b>必要补偿、不可删</b>。三条不变量（改动前请先读这里，勿误删）：
     * <ol>
     *   <li><b>收全量广播</b>：预览窗必须与现场大屏收到同样的指令（含 code 15/16 缓存指令，
     *       否则预览窗那份同源缓存预取不了 / 清不掉）；</li>
 *   <li><b>不计入 online、不算控制器消费者</b>：在线台数只认 {@link SessionKeys#WEDDING_SHOW}
 *       （见各处 {@code onlineCount} 与 {@code ScreenClockService#hasConsumer}；
 *       控制台观察会话 {@code ADMIN_WATCH} 算消费者、但同样不计入 online）；
 *       预览窗只是镜子，不能把 ACTIVE/IDLE/FROZEN 生命态或 keepAwake 续期带偏；</li>
     *   <li><b>上行一律忽略</b>：预览窗上报的任何消息都不落状态、不转发
     *       （见 {@code WeddingShowBulletHandler#handleMessage} 的 {@code isPreviewSession} 早退）。</li>
     * </ol>
     *
     * @param key    目标会话键
     * @param msg    提示文案
     * @param data   载荷（JSON 串或 null）
     * @param states 指令码
     * @return 对<b>目标会话键</b>的投递结果（预览窗为尽力投递，不影响返回码）
     */
    public Pair<Integer, String> sendMessageToAll(String key, String msg, String data, DefinedCode states) {
        if (SessionKeys.WEDDING_SHOW.name().equals(key)) {
            val result = deliver(key, msg, data, states);
            // 预览窗镜像：尽力而为，失败不影响「现场大屏」的投递结论
            deliver(SessionKeys.SCREEN_PREVIEW.name(), msg, data, states);
            return result;
        }
        return deliver(key, msg, data, states);
    }

    /**
     * 向某会话键下的所有连接投递一条消息，并顺手清理「已死但还在表里」的连接。
     *
     * <p><b>一条失败绝不能中断其余投递</b>：现场掉线的屏（拔网线、浏览器崩溃、进程被强杀）
     * 都不会发 WebSocket 关闭帧，于是它以「已死但仍在集合里」的形式留下来；而遍历是按
     * 插入顺序的——若第一条就 {@code return}，<b>排在它后面的所有活屏都收不到任何指令</b>，
     * 现象是「控制台点什么都没反应」而在线数一切正常。实测就踩到过：一块幽灵会话占着
     * 在线数 1，同时把广播全部吃掉。
     *
     * @return 至少一台投递成功返回 {@code 0}；会话键不存在、集合为空、或无一成功返回 {@code -1}
     * （调用方据此如实提示「当前没有大屏在线」）
     */
    private Pair<Integer, String> deliver(String key, String msg, String data, DefinedCode states) {
        val sessions = sessionMap.get(key);
        if (sessions == null) return Pair.of(-1, "sessions为空,发送失败");

        val payload = JsonUtils.toJson(RGenerator.resCustom(states.getCode(), msg, data));
        var delivered = 0;
        var failed = 0;
        // 快照迭代：下面会在遍历中因「判定死亡」而修改集合
        for (WebSocketSession session : new ArrayList<>(sessions)) {
            try {
                if (!session.isOpen()) throw new IOException("连接已关闭");
                session.sendMessage(new TextMessage(payload));
                // 只把「活着的连接」算作投递成功：写进黑洞也算成功的话，
                // 控制台会提示「已推送（1 台大屏）」而现场其实一台都没有
                if (isLive(session)) delivered += 1;
            } catch (IOException | IllegalStateException e) {
                failed += 1;
                log.info("[会话] 投递失败，判定为死连接并摘除：key={} session={}（{}）",
                        key, session.getId(), e.getMessage());
                dropSession(key, session);
            }
        }
        if (delivered > 0) return Pair.of(0, "全部发送完成");
        if (failed > 0) return Pair.of(-1, "发送失败");
        return Pair.of(-1, "sessions为空,发送失败");
    }

    /**
     * 收到该连接的上行（任何一帧都算）：它是「这块屏还活着」的唯一证据。
     *
     * <p>由 WS 回调在**每一帧到达时**调用（含心跳），与指令码无关——未知 code 也不影响续期，
     * 这样将来加协议不会顺手把心跳弄丢。
     */
    public void touch(WebSocketSession session) {
        lastSeenAt.put(session, System.currentTimeMillis());
    }

    /** 该连接最近是否说过话（窗口内）；没有记录时按活着处理，宁可多算也不漏报 */
    private boolean isLive(WebSocketSession session) {
        val seen = lastSeenAt.get(session);
        return seen == null || System.currentTimeMillis() - seen <= LIVE_WINDOW_MS;
    }

    /**
     * 某通道当前在线连接数（大屏控制台的「在线 N 台」展示用）。
     *
     * <p><b>只数「最近说过话」的连接</b>：掉线的屏不会自己注销（不发关闭帧），光看集合大小
     * 会把它们一直算进去——控制台就会长期显示「1 台大屏在线」，操作者以为现场屏开着，
     * 而「已推送（1 台大屏）」的提示也是假的。
     *
     * <p>注意<b>不</b>因此把它们从集合里剔除：它可能只是暂时没说话（标签被冻结），
     * 广播照发不误，等它恢复上行自然又会出现在线数里。
     *
     * @param key 通道名
     * @return 在线连接数；通道不存在返回 0
     */
    public int onlineCount(String key) {
        Set<WebSocketSession> sessions = sessionMap.get(key);
        if (sessions == null) return 0;
        var live = 0;
        for (WebSocketSession session : new ArrayList<>(sessions)) {
            if (isLive(session)) live += 1;
        }
        return live;
    }

    public static class LimitedLinkedHashSet<E> extends LinkedHashSet<E> {
        private final int maxSize;

        public LimitedLinkedHashSet(int maxSize) {
            super();
            this.maxSize = maxSize;
        }

        @Override
        public boolean add(E e) {
            if (size() >= maxSize) {
                Iterator<E> iterator = iterator();
                if (iterator.hasNext()) {
                    iterator.next();
                    iterator.remove();
                }
            }
            return super.add(e);
        }
    }
}
