package vip.maosi.weddingServer.handler;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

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
 * {@link WeddingShowBulletHandler} 三期上行测试（docs/08 §8.3 SC3-BE-2/3）。
 *
 * <p>覆盖：上行 code 9（照片墙进度）存运行态 + 转发给管理台且**不回显大屏**；
 * 上行 code 17 的 {@code cache} 段（资源缓存进度）规整入库并转发；
 * 一期 code 17 的 music/video 行为不变（回归）。
 *
 * @author Alex（工程师，SC3-BE-2/3）
 */
class WeddingShowBulletHandlerPhase3Test {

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

    private WebSocketSession session() throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        when(session.getUri()).thenReturn(URI.create("ws://localhost/ws/weddingShow"));
        when(session.getAttributes()).thenReturn(new HashMap<>());
        doNothing().when(session).sendMessage(any());
        return session;
    }

    // ------------------------------------------------------------------
    //  code 9：照片墙进度
    // ------------------------------------------------------------------

    @Test
    @DisplayName("上行 code 9：存 screenProgress + 转发 ADMIN_WATCH（code 9）；不回显大屏自身")
    void progress9_storesAndForwards() throws Exception {
        WebSocketSession session = session();
        handler.handleMessage(session, new TextMessage(
                "{\"code\":9,\"msg\":\"\",\"data\":{\"hash\":\"abc\",\"index\":4,\"fx\":\"fade\",\"ts\":1}}"));

        assertThat(siteRuntimeState.getScreenProgress()).contains("\"index\":4").contains("\"hash\":\"abc\"");

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("照片墙进度"), dataCaptor.capture(), eq(DefinedCode.PROGRESS));
        assertThat(dataCaptor.getValue()).contains("\"index\":4");
        // 绝不回显给现场大屏（避免自转发）
        verify(sessionManagerUtils, never()).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                anyString(), any(), eq(DefinedCode.PROGRESS));
    }

    @Test
    @DisplayName("上行 code 9：data 为已序列化 JSON 串也能解析")
    void progress9_textualData() throws Exception {
        WebSocketSession session = session();
        handler.handleMessage(session, new TextMessage(
                "{\"code\":9,\"data\":\"{\\\"index\\\":2}\"}"));
        assertThat(siteRuntimeState.getScreenProgress()).contains("\"index\":2");
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("照片墙进度"), anyString(), eq(DefinedCode.PROGRESS));
    }

    // ------------------------------------------------------------------
    //  code 17：资源缓存进度（三期新增 cache 段）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("上行 code 17 带 cache：规整为 {cached,total,caching,preview,ts} 存运行态并转发")
    void cacheReport17_normalizedAndForwarded() throws Exception {
        WebSocketSession session = session();
        handler.handleMessage(session, new TextMessage(
                "{\"code\":17,\"data\":{\"cache\":{\"cached\":3,\"total\":5,\"caching\":true,"
                        + "\"preview\":false}}}"));

        String stored = siteRuntimeState.getCacheState();
        assertThat(JsonUtils.readTree(stored).path("cached").asInt()).isEqualTo(3);
        assertThat(JsonUtils.readTree(stored).path("total").asInt()).isEqualTo(5);
        assertThat(JsonUtils.readTree(stored).path("caching").asBoolean()).isTrue();
        assertThat(JsonUtils.readTree(stored).path("preview").asBoolean()).isFalse();
        assertThat(JsonUtils.readTree(stored).path("ts").asLong()).isGreaterThan(0L);

        ArgumentCaptor<String> dataCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("媒体状态上报"), dataCaptor.capture(), eq(DefinedCode.MEDIA_STATE));
        assertThat(dataCaptor.getValue()).contains("cache").contains("\"cached\":3");
    }

    // ------------------------------------------------------------------
    //  回归：一期 code 17 行为不变
    // ------------------------------------------------------------------

    @Test
    @DisplayName("回归：code 17 的 music/video 仍存运行态并原样转发（行为不变）")
    void regression_mediaState17() throws Exception {
        WebSocketSession session = session();
        handler.handleMessage(session, new TextMessage(
                "{\"code\":17,\"data\":{\"music\":{\"name\":\"进行曲\",\"current\":1.0},"
                        + "\"video\":{\"name\":\"开场片\",\"current\":0.0}}}"));

        assertThat(siteRuntimeState.getScreenMusicState()).contains("进行曲");
        assertThat(siteRuntimeState.getScreenVideoState()).contains("开场片");
        verify(sessionManagerUtils).sendMessageToAll(eq(SessionKeys.ADMIN_WATCH.name()),
                eq("媒体状态上报"), anyString(), eq(DefinedCode.MEDIA_STATE));
        verify(sessionManagerUtils, never()).sendMessageToAll(eq(SessionKeys.WEDDING_SHOW.name()),
                anyString(), any(), eq(DefinedCode.MEDIA_STATE));
    }

    @Test
    @DisplayName("回归：未知 code（99）静默忽略；非 JSON 不抛异常")
    void regression_unknownIgnored() throws Exception {
        WebSocketSession session = session();
        handler.handleMessage(session, new TextMessage("{\"code\":99,\"data\":{\"index\":1}}"));
        handler.handleMessage(session, new TextMessage("not-json"));
        Mockito.verify(sessionManagerUtils, never()).sendMessageToAll(anyString(), anyString(), any(), any());
        assertThat(siteRuntimeState.getScreenProgress()).isEmpty();
    }
}
