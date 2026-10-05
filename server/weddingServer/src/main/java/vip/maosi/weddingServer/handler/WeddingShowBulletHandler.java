package vip.maosi.weddingServer.handler;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotNull;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.service.ScreenClockService;
import vip.maosi.weddingServer.service.ScreenService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

/**
 * 大屏通道处理器（docs/08 §3，一期扩展为「双会话键 + 上行转发」）。
 *
 * <p>同一条 {@code /ws/weddingShow} 承载三类连接，由查询参数区分会话键：
 * <ul>
 *   <li>无参数 / 其它 → {@link SessionKeys#WEDDING_SHOW}：现场大屏，<b>计入</b>在线台数；</li>
 *   <li>{@code ?role=admin} → {@link SessionKeys#ADMIN_WATCH}：管理台观察会话，
 *       <b>不计入</b>在线台数，只收服务端状态推送（code 20）与大屏上行转发（code 17）；</li>
 *   <li>{@code ?role=preview} → {@link SessionKeys#SCREEN_PREVIEW}：管理台「大屏实时预览」
 *       预览窗，<b>计入</b> {@code status.previews}、<b>不计入</b>在线台数，也<b>不作为</b>
 *       控制器消费者；其上行一律被忽略（真实大屏才是唯一真相源）。</li>
 * </ul>
 *
 * <p><b>上行转发（§3.3）</b>：大屏经上行发 {@code {code:17, data:{music:{...}, video:{...}}}}
 * 上报音乐 / 视频播放状态（三期另含 {@code cache} 段回报资源缓存进度），服务端做两件事：
 * ① 存运行态（{@code SiteRuntimeState.Live.screenMusicState / screenVideoState / cacheState}，
 * 管理台进度条用）；② 原样转发给 {@code ADMIN_WATCH} 会话。<b>只转发给管理台，
 * 绝不回发给大屏自身</b>（否则大屏会收到自己刚发的上报，造成自转发）。
 *
 * <p><b>三期新增</b>：上行 {@code {code:9, data:{hash,index,fx,ts}}}（照片墙进度）——
 * 存 {@code screenProgress} 并转发给管理台（{@link DefinedCode#PROGRESS}），
 * 供 {@code status.photoIndex} 与 {@code live-state} 对齐、管理台高亮当前张。
 * 任一有效上行同时作为「消费者心跳」续期 {@link ScreenClockService}。
 *
 * <p><b>兼容红线</b>：大屏端对未知 code 静默忽略；服务端同样对非 17 的上行静默忽略，
 * 不上报错——分期上线时旧大屏 / 未来大屏都不会被打挂。
 *
 * @author Alex（工程师，移植 / SC1-BE-3）
 */
@Slf4j
@Component
public class WeddingShowBulletHandler implements WebSocketHandler {

    /** 会话属性名：记录该连接挂在哪个会话键下，断开时按原键移除，避免跨集合误删 */
    private static final String KEY_ATTR = "__wedding_ws_key";

    @Autowired
    SessionManagerUtils sessionManagerUtils;

    @Autowired
    SiteRuntimeState siteRuntimeState;

    /**
     * 控制器生命周期（三期 SC3-BE-1）：大屏上行 = 「屏还活着」的消费者信号，收到即续期。
     * {@code required=false}：standalone 单测不装配 Spring，字段为空时跳过续期。
     */
    @Autowired(required = false)
    ScreenClockService screenClock;

    /**
     * 大屏服务：上行在这里被当作<b>传感器</b>喂给它（缓冲卡顿纠偏、播完通知），
     * 由它决定「下一首放什么 / 播放头该在哪」——「谁说了算」始终在服务端。
     * {@code required=false}：standalone 单测不装配 Spring，为空时跳过。
     */
    @Autowired(required = false)
    ScreenService screenService;

    @Override
    public void afterConnectionEstablished(@NotNull WebSocketSession session) throws Exception {
        TextMessage replyTextMessage;
        replyTextMessage = new TextMessage(JsonUtils.toJson(RGenerator
                .resCustom(DefinedCode.SUCCESS.getCode(), "连接成功", null)));
        session.sendMessage(replyTextMessage);
        val key = resolveSessionKey(session);
        sessionManagerUtils.addSession(key, session);
        // 记下挂载的键：断开时按原键移除（管理台会话不能被当成大屏台数误删）
        val attributes = session.getAttributes();
        if (attributes != null) {
            attributes.put(KEY_ATTR, key);
        }
    }

    /**
     * 由查询参数决定会话键：{@code role=preview} → 预览窗会话，
     * {@code role=admin} → 管理台观察会话，其余（含无参数）→ 现场大屏会话（默认，保持既有行为不变）。
     *
     * <p>先判 preview 再判 admin：两者互斥，但顺序固定下来避免「包含匹配」将来踩坑。
     */
    private String resolveSessionKey(WebSocketSession session) {
        val uri = session.getUri();
        val query = uri == null ? null : uri.getQuery();
        if (query != null && query.contains("role=preview")) {
            return SessionKeys.SCREEN_PREVIEW.name();
        }
        if (query != null && query.contains("role=admin")) {
            return SessionKeys.ADMIN_WATCH.name();
        }
        return SessionKeys.WEDDING_SHOW.name();
    }

    @Override
    public void handleMessage(@NotNull WebSocketSession session, @NotNull WebSocketMessage<?> message) throws Exception {
        if (!(message instanceof TextMessage)) return;
        // 「这块屏还活着」的唯一证据：任何一帧都续期（含心跳、含后面的预览窗早退路径）。
        // 在线台数只认窗口内说过话的连接，否则掉线的屏会一直挂在线列表里。
        sessionManagerUtils.touch(session);
        // 预览窗上行一律忽略：预览窗是本机镜像、不是现场消费者——既不写运行态、不转发给管理台，
        // 也不续期控制器生命周期（否则管理台一开预览就把 IDLE 顶成 ACTIVE，掩盖真实停摆）。
        if (isPreviewSession(session)) return;
        val node = JsonUtils.readTree(((TextMessage) message).getPayload());
        if (node == null) return;
        val code = node.path("code").asInt(-1);
        // 只认已知的上行：code 17（媒体状态上报，一期）+ code 9（照片墙进度，三期）；
        // 其余（含未知）静默忽略——兼容红线：分期上线时旧大屏 / 未来大屏都不被打挂。
        if (code == DefinedCode.MEDIA_STATE.getCode()) {
            handleMediaState(node);
        } else if (code == DefinedCode.PROGRESS.getCode()) {
            handleProgress(node);
        }
    }

    /** 该连接是否挂在预览窗会话键下（预览窗的上行不参与运行态与生命周期）。 */
    private boolean isPreviewSession(WebSocketSession session) {
        val attributes = session.getAttributes();
        val key = attributes == null ? null : attributes.get(KEY_ATTR);
        return SessionKeys.SCREEN_PREVIEW.name().equals(key);
    }

    /**
     * 媒体状态上报（code 17）：大屏音乐 / 视频正在播什么、播到哪一秒，以及（三期）
     * 资源缓存预取进度。
     *
     * <p>两件事：① 存运行态（{@code Live}，瞬态不落库）——与 {@code /config/screen-state}
     * 的瞬态字段同源、供 {@code status} / {@code live-state} 渲染；
     * ② 原样转发给 {@code ADMIN_WATCH}，<b>绝不回发给大屏自身</b>。
     */
    private void handleMediaState(JsonNode node) {
        val payload = extractPayload(node);
        if (payload == null) return;
        keepAwake();
        // 先喂给大屏服务：它才是权威状态的主人（播完切片 / 卡顿纠偏都由它决定），
        // 改完会把新快照广播给所有屏。下面写运行态只是保留既有出口（旧契约不变）。
        if (screenService != null) {
            screenService.onClientReport(payload);
        }
        if (payload.has("music") && !payload.get("music").isNull()) {
            siteRuntimeState.setScreenMusicState(JsonUtils.toJson(payload.get("music")));
        }
        if (payload.has("video") && !payload.get("video").isNull()) {
            siteRuntimeState.setScreenVideoState(JsonUtils.toJson(payload.get("video")));
        }
        // 三期（SC3-BE-3）：资源缓存预取进度，规整为 {cached,total,caching,preview,ts}
        if (payload.has("cache") && !payload.get("cache").isNull()) {
            val cache = payload.get("cache");
            val clean = JsonUtils.newObject();
            clean.put("cached", cache.path("cached").asInt(0));
            clean.put("total", cache.path("total").asInt(0));
            clean.put("caching", cache.path("caching").asBoolean(false));
            clean.put("preview", cache.path("preview").asBoolean(false));
            clean.put("ts", System.currentTimeMillis());
            siteRuntimeState.setCacheState(JsonUtils.toJson(clean));
        }
        sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(), "媒体状态上报",
                JsonUtils.toJson(payload), DefinedCode.MEDIA_STATE);
    }

    /**
     * 照片墙进度上报（code 9，三期 SC3-BE-2）：大屏翻页后发 {@code {hash, index, fx, ts}}。
     *
     * <p>存运行态（{@code screenProgress}）→ {@code status.photoIndex} / {@code live-state}
     * 由它派生；再原样转发给管理台（当前张高亮 / 预览跟翻）。<b>只发 ADMIN_WATCH，
     * 不回显给大屏自身</b>。
     */
    private void handleProgress(JsonNode node) {
        val payload = extractPayload(node);
        if (payload == null) return;
        keepAwake();
        siteRuntimeState.setScreenProgress(JsonUtils.toJson(payload));
        sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(), "照片墙进度",
                JsonUtils.toJson(payload), DefinedCode.PROGRESS);
    }

    /** 取 {@code data} 载荷：允许对象（推荐）或已序列化的 JSON 串；无 / 非法返回 null。 */
    private JsonNode extractPayload(JsonNode node) {
        val data = node.get("data");
        if (data == null || data.isNull()) return null;
        val payload = data.isTextual() ? JsonUtils.readTree(data.asText()) : data;
        return payload == null || payload.isNull() ? null : payload;
    }

    /** 大屏上行 = 「屏还活着」的消费者信号，续期控制器生命周期（未装配时钟时跳过）。 */
    private void keepAwake() {
        if (screenClock != null) {
            screenClock.keepAwake();
        }
    }

    /**
     * 传输层异常：<b>「对端已经没了」的最早信号</b>，必须在这里就把会话摘掉。
     *
     * <p>原本是空实现，代价很实在：Spring / Tomcat 的 WebSocket 写入是异步的，socket 断掉时
     * 失败通常<b>不会</b>抛给 {@code sendMessage} 的调用方，而是送到这里（或干脆静默）。
     * 于是掉线的屏会一直占着在线数——控制台显示「1 台大屏在线」、操作者以为现场屏开着，
     * 广播还持续投进黑洞，只能等容器的空闲上限（见 {@code WebSocketConfig}）兜底，
     * 白报一两分钟。实测就踩到过。
     */
    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.info("[会话] 传输异常，摘除连接：session={}（{}）",
                session.getId(), exception == null ? "unknown" : exception.getMessage());
        dropConnection(session);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus closeStatus) {
        dropConnection(session);
    }

    /**
     * 摘除连接（传输异常与正常关闭共用）。
     *
     * <p>按建立时记下的会话键移除：一条通道里的管理台 / 预览窗会话不能被当成大屏台数误删。
     * 关闭连接由 {@link SessionManagerUtils} 负责（带 {@code isOpen} 守卫，
     * 已断开的连接再关是安全的空操作）。
     */
    private void dropConnection(WebSocketSession session) {
        val attributes = session.getAttributes();
        Object key = attributes == null ? null : attributes.get(KEY_ATTR);
        sessionManagerUtils.removeSession(
                key == null ? SessionKeys.WEDDING_SHOW.name() : key.toString(), session);
    }

    @Override
    public boolean supportsPartialMessages() {
        return false;
    }
}
