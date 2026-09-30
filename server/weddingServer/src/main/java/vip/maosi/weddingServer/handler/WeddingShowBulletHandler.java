package vip.maosi.weddingServer.handler;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotNull;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.service.ScreenClockService;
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

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) throws Exception {

    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus closeStatus) throws Exception {
        val attributes = session.getAttributes();
        Object key = attributes == null ? null : attributes.get(KEY_ATTR);
        sessionManagerUtils.removeSession(
                key == null ? SessionKeys.WEDDING_SHOW.name() : key.toString(), session);
        session.close();
    }

    @Override
    public boolean supportsPartialMessages() {
        return false;
    }
}
