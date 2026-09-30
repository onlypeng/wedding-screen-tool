package vip.maosi.weddingServer.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/**
 * {@link SessionManagerUtils} 预览窗投递语义测试（F2）。
 *
 * <p>要点：大屏广播（{@code WEDDING_SHOW}）同时投递给预览窗（{@code SCREEN_PREVIEW}），
 * 但两者的在线计数互不影响——预览窗「收得到指令」却「不算在线大屏」。
 *
 * @author Alex（工程师，F2）
 */
class SessionManagerUtilsTest {

    private WebSocketSession mockSession() throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        doNothing().when(session).sendMessage(any());
        return session;
    }

    @Test
    @DisplayName("大屏广播同时投递预览窗；预览不计入大屏在线台数")
    void broadcastReachesPreviewButNotCountedOnline() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession screen = mockSession();
        WebSocketSession preview = mockSession();
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), screen);
        utils.addSession(SessionKeys.SCREEN_PREVIEW.name(), preview);

        utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "弹幕开关", "true", DefinedCode.BULLET_SWITCH);

        verify(screen).sendMessage(any(TextMessage.class));
        verify(preview).sendMessage(any(TextMessage.class));   // 预览窗镜像现场指令
        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isEqualTo(1);
        assertThat(utils.onlineCount(SessionKeys.SCREEN_PREVIEW.name())).isEqualTo(1);
    }

    @Test
    @DisplayName("无现场大屏时：返回失败（离线提示语义不变），预览窗仍尽力投递")
    void noScreenStillDeliversToPreview() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession preview = mockSession();
        utils.addSession(SessionKeys.SCREEN_PREVIEW.name(), preview);

        var pair = utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片", null, DefinedCode.UPDATE_IMG);

        assertThat(pair.getLeft()).isEqualTo(-1);              // 没有现场大屏 → 失败，如实提示
        verify(preview).sendMessage(any(TextMessage.class));   // 预览窗照常收到
    }
}
