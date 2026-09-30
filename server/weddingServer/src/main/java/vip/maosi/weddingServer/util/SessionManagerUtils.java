package vip.maosi.weddingServer.util;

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

@Component
public class SessionManagerUtils {
    private final HashMap<String, Set<WebSocketSession>> sessionMap = new HashMap<>();

    public Pair<Integer, String> addSession(String key, WebSocketSession session) {
        int maxSessions = 10000; // 防止OOM
        if (StringUtils.isEmpty(key)) return Pair.of(-1, "key不能为空");
        if (sessionMap.get(key) == null) {
            Set<WebSocketSession> sessions = Collections.synchronizedSet(new LimitedLinkedHashSet<>(maxSessions));
            sessions.add(session);
            sessionMap.put(key, sessions);
            return Pair.of(0, "保存成功");
        }
        val socketSessions = sessionMap.get(key);
        socketSessions.add(session);
        return Pair.of(0, "保存成功");
    }

    public Pair<Integer, String> removeSession(String key, WebSocketSession session) {
        if (StringUtils.isEmpty(key)) return Pair.of(-1, "key不能为空");
        var webSocketSessions = sessionMap.get(key);
        if (webSocketSessions == null) return Pair.of(-1, "sessions为空");
        webSocketSessions.remove(session);
        return Pair.of(0, "删除成功");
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
     *   <li><b>不计入 online、不续期消费者心跳</b>：在线台数只认 {@link SessionKeys#WEDDING_SHOW}
     *       （见各处 {@code onlineCount} 与 {@code ScreenClockService#onlineScreens}）；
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
     * 向某会话键下的所有连接投递一条消息。
     *
     * @return 会话集合不存在返回 {@code -1}；有连接时逐条发送，全部成功返回 {@code 0}，
     * 任一条 IOException 返回 {@code -1}（不中断其余投递）
     */
    private Pair<Integer, String> deliver(String key, String msg, String data, DefinedCode states) {
        var webSocketSessions = sessionMap.get(key);
        if (webSocketSessions == null) return Pair.of(-1, "sessions为空,发送失败");

        for (WebSocketSession session : webSocketSessions) {
            try {
                session.sendMessage(new TextMessage(JsonUtils.toJson(RGenerator.resCustom(states.getCode(), msg, data))));
            } catch (IOException e) {
                e.printStackTrace();
                return Pair.of(-1, "发送失败");
            }
        }
        return Pair.of(0, "全部发送完成");
    }

    /**
     * 某通道当前在线连接数（大屏控制台的「在线 N 台」展示用）。
     *
     * @param key 通道名
     * @return 在线连接数；通道不存在返回 0
     */
    public int onlineCount(String key) {
        Set<WebSocketSession> sessions = sessionMap.get(key);
        return sessions == null ? 0 : sessions.size();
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