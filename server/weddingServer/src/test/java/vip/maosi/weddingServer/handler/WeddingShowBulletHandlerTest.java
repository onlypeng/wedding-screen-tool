package vip.maosi.weddingServer.handler;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.io.IOException;
import java.net.URI;
import java.util.HashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@link WeddingShowBulletHandler} 一期测试（docs/08 §3，SC1-BE-3）。
 * 覆盖：role 查询参数决定会话键（管理台挂 ADMIN_WATCH、大屏挂 WEDDING_SHOW）、
 * 断开按原键移除、上行 code 17 存运行态并转发给管理台会话、未知 code 静默忽略。
 *
 * @author Alex（工程师，SC1-BE-3）
 */
class WeddingShowBulletHandlerTest {

    private WeddingShowBulletHandler handler;
    private SessionManagerUtils sessionManagerUtils;
    private SiteRuntimeState siteRuntimeState;

    @BeforeEach
    void setUp() {
        sessionManagerUtils = mock(SessionManagerUtils.class);
        siteRuntimeState = new SiteRuntimeState();
        handler = new WeddingShowBulletHandler();
        ReflectionTestUtils.setField(handler, "sessionManagerUtils", sessionManagerUtils);
        ReflectionTestUtils.setField(handler, "siteRuntimeState", siteRuntimeState);
    }

    private WebSocketSession session(String query) throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        when(session.getUri()).thenReturn(URI.create("ws://localhost/ws/weddingShow" + query));
        when(session.getAttributes()).thenReturn(new HashMap<>());
        doNothing().when(session).sendMessage(any());
        return session;
    }

    // ------------------------------------------------------------------
    //  会话键
    // ------------------------------------------------------------------

    @Test
    @DisplayName("?role=admin → 挂 ADMIN_WATCH（管理台不计入大屏台数）")
    void adminRole_joinsAdminWatch() throws Exception {
        WebSocketSession session = session("?role=admin");
        handler.afterConnectionEstablished(session);

        verify(sessionManagerUtils).addSession(eq(SessionKeys.ADMIN_WATCH.name()), eq(session));
        // 会话属性记下挂载的键（断开时按原键移除）
        assertThat(session.getAttributes().get("__wedding_ws_key"))
                .isEqualTo(SessionKeys.ADMIN_WATCH.name());
    }

    @Test
    @DisplayName("无 role 参数 → 挂 WEDDING_SHOW（现场大屏，计入在线台数）")
    void noRole_joinsWeddingShow() throws Exception {
        WebSocketSession session = session("");
        handler.afterConnectionEstablished(session);

        verify(sessionManagerUtils).addSession(eq(SessionKeys.WEDDING_SHOW.name()), eq(session));
        assertThat(session.getAttributes().get("__wedding_ws_key"))
                .isEqualTo(SessionKeys.WEDDING_SHOW.name());
    }

    @Test
    @DisplayName("?role=preview → 挂 SCREEN_PREVIEW（预览窗不计入大屏台数）")
    void previewRole_joinsPreview() throws Exception {
        WebSocketSession session = session("?role=preview");
        handler.afterConnectionEstablished(session);

        verify(sessionManagerUtils).addSession(eq(SessionKeys.SCREEN_PREVIEW.name()), eq(session));
        assertThat(session.getAttributes().get("__wedding_ws_key"))
                .isEqualTo(SessionKeys.SCREEN_PREVIEW.name());
    }

    @Test
    @DisplayName("预览窗上行 code 17 被忽略：不写运行态、不转发（真实大屏才是真相源）")
    void previewUpstream_ignored() throws Exception {
        WebSocketSession session = session("?role=preview");
        handler.afterConnectionEstablished(session);

        handler.handleMessage(session, new TextMessage(
                "{\"code\":17,\"data\":{\"music\":{\"name\":\"预览\",\"current\":1,\"ts\":1}}}"));

        assertThat(siteRuntimeState.getScreenMusicState()).isEmpty();
        verify(sessionManagerUtils, never()).sendMessageToAll(anyString(), anyString(), any(), any());
    }

    @Test
    @DisplayName("断开：按挂载时的键移除（管理台从 ADMIN_WATCH 移除，不影响大屏集合）")
    void close_removesFromOriginalKey() throws Exception {
        WebSocketSession session = session("?role=admin");
        handler.afterConnectionEstablished(session);
        handler.afterConnectionClosed(session, CloseStatus.NORMAL);

        verify(sessionManagerUtils).removeSession(eq(SessionKeys.ADMIN_WATCH.name()), eq(session));
        verify(sessionManagerUtils, never()).removeSession(eq(SessionKeys.WEDDING_SHOW.name()), any());
    }

    @Test
    @DisplayName("传输异常（对端已死）同样摘除会话：否则在线数一直虚高、广播白投")
    void transportError_removesSession() throws Exception {
        WebSocketSession session = session("");
        handler.afterConnectionEstablished(session);

        // 这曾是空实现：信号被直接丢掉，掉线的屏一直占着在线数，
        // 只能等容器的会话空闲上限兜底（控制台白报一两分钟「有屏在线」）
        handler.handleTransportError(session, new IOException("broken pipe"));

        verify(sessionManagerUtils).removeSession(eq(SessionKeys.WEDDING_SHOW.name()), eq(session));
    }

    // ------------------------------------------------------------------
    //  上行 code 17
    // ------------------------------------------------------------------

    @Test
    @DisplayName("上行 code 17：存运行态（music/video）+ 原样转发给 ADMIN_WATCH")
    void upstream17_storesAndForwards() throws Exception {
        WebSocketSession session = session("");
        handler.afterConnectionEstablished(session);

        String payload = "{\"code\":17,\"msg\":\"\",\"data\":{"
                + "\"music\":{\"name\":\"婚礼进行曲\",\"current\":3.5,\"duration\":180,"
                + "\"playing\":true,\"stopped\":false,\"ts\":1},"
                + "\"video\":{\"name\":\"开场片\",\"current\":0,\"duration\":60,"
                + "\"playing\":false,\"stopped\":false,\"ts\":1}}}";
        handler.handleMessage(session, new TextMessage(payload));

        assertThat(siteRuntimeState.getScreenMusicState()).contains("婚礼进行曲").contains("\"current\":3.5");
        assertThat(siteRuntimeState.getScreenVideoState()).contains("开场片");

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("媒体状态上报"), dataCaptor.capture(), eq(DefinedCode.MEDIA_STATE));
        // 转发的是原样的 data（含 music/video），且不再回发给大屏自身
        assertThat(dataCaptor.getValue()).contains("music").contains("video").contains("婚礼进行曲");
        verify(sessionManagerUtils, never()).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                anyString(), any(), eq(DefinedCode.MEDIA_STATE));
    }

    @Test
    @DisplayName("未知 code（如 99）静默忽略：不存运行态、不转发")
    void unknownCode_ignored() throws Exception {
        WebSocketSession session = session("");
        handler.handleMessage(session, new TextMessage("{\"code\":99,\"data\":{\"music\":{\"name\":\"x\"}}}"));

        assertThat(siteRuntimeState.getScreenMusicState()).isEmpty();
        verify(sessionManagerUtils, never()).sendMessageToAll(anyString(), anyString(), any(), any());
    }

    @Test
    @DisplayName("非 JSON / 非文本消息：静默忽略，不抛异常")
    void malformedMessage_ignored() throws Exception {
        WebSocketSession session = session("");
        handler.handleMessage(session, new TextMessage("not-json"));
        handler.handleMessage(session, new org.springframework.web.socket.PongMessage(
                java.nio.ByteBuffer.wrap(new byte[]{1})));
        verify(sessionManagerUtils, never()).sendMessageToAll(anyString(), anyString(), any(), any());
    }
}
