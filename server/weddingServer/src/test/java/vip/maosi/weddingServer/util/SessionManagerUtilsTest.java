package vip.maosi.weddingServer.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;

import java.io.IOException;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * {@link SessionManagerUtils} 投递语义测试。
 *
 * <p>两组要点：
 * <ol>
 *   <li><b>预览窗</b>（F2）：大屏广播同时投递给预览窗，但预览窗「收得到指令」却
 *       「不计入在线大屏台数」；</li>
 *   <li><b>死连接</b>：现场屏掉线（拔网线 / 浏览器崩溃 / 进程被强杀）<b>不会发 WebSocket
 *       关闭帧</b>，于是它以「已死但仍在表里」的形式留下来。这种幽灵既要被清出在线列表，
 *       也绝不能阻断其余投递——旧实现一条失败就 {@code return}，而遍历按插入顺序，
 *       于是排在幽灵后面的活屏全都收不到指令，现象是「控制台点什么都没反应」而在线数正常。</li>
 * </ol>
 *
 * @author Alex（工程师，F2 / 幽灵会话收口）
 */
class SessionManagerUtilsTest {

    /** 一个「活着」的连接：isOpen=true 且写入不抛 */
    private WebSocketSession mockSession() throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        when(session.isOpen()).thenReturn(true);
        doNothing().when(session).sendMessage(any());
        return session;
    }

    /** 一个「已死」的连接：看起来还开着（没收到关闭帧），但一写就抛 */
    private WebSocketSession mockGhost() throws Exception {
        WebSocketSession ghost = mock(WebSocketSession.class);
        when(ghost.isOpen()).thenReturn(true);
        doThrow(new IOException("broken pipe")).when(ghost).sendMessage(any());
        return ghost;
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

    @Test
    @DisplayName("死连接不阻断其余投递：排在它后面的活屏照样收到")
    void deadSessionDoesNotBlockOthers() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession ghost = mockGhost();
        WebSocketSession live = mockSession();
        // 幽灵**先**入列：遍历按插入顺序，旧实现第一条就 return，活屏什么都收不到
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), ghost);
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), live);

        var pair = utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "弹幕开关", "true",
                DefinedCode.BULLET_SWITCH);

        verify(live).sendMessage(any(TextMessage.class));
        assertThat(pair.getLeft()).isEqualTo(0);   // 还有活屏 → 投递成功
    }

    @Test
    @DisplayName("死连接被就地摘除并关闭：否则控制台一直显示「1 台在线」、还白占 fd")
    void deadSessionIsDroppedAndClosed() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession ghost = mockGhost();
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), ghost);
        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isEqualTo(1);

        utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片", null, DefinedCode.UPDATE_IMG);

        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isZero();
        verify(ghost).close();
    }

    @Test
    @DisplayName("全是死连接时如实返回失败：控制台才会说「当前没有大屏在线」而不是「已推送（1 台）」")
    void allDeadSessionsReportOffline() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), mockGhost());

        var pair = utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "推送音乐", "{}",
                DefinedCode.MUSIC_PUSH);

        assertThat(pair.getLeft()).isEqualTo(-1);
        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isZero();
    }

    @Test
    @DisplayName("已关闭的会话同样被摘除（不必等到写失败）")
    void closedSessionIsDropped() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession closed = mock(WebSocketSession.class);
        when(closed.isOpen()).thenReturn(false);
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), closed);

        utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片", null, DefinedCode.UPDATE_IMG);

        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isZero();
    }

    @Test
    @DisplayName("静默超窗口的屏不再计入在线数（掉线的屏不会自己注销，控制台不能一直显示「1 台在线」）")
    void silentSessionIsNotCountedOnline() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession ghost = mockSession();
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), ghost);
        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isEqualTo(1);

        makeSilent(utils, ghost, 130_000L);   // 窗口 120 秒

        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isZero();
        // 注意：只是「不计入在线」，不从集合里剔除——它可能只是被浏览器节流了，
        // 广播照发，等它再说话就自动回到在线列表
        verify(ghost, never()).close();
    }

    @Test
    @DisplayName("说一句话就重新计入在线（暂时没说话的屏不该被永久除名）")
    void touchBringsSessionBackOnline() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession session = mockSession();
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), session);
        makeSilent(utils, session, 130_000L);
        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isZero();

        utils.touch(session);

        assertThat(utils.onlineCount(SessionKeys.WEDDING_SHOW.name())).isEqualTo(1);
    }

    @Test
    @DisplayName("静默的屏不算「投递成功」：否则会假报「已推送（1 台大屏）」")
    void silentSessionDoesNotCountAsDelivered() throws Exception {
        SessionManagerUtils utils = new SessionManagerUtils();
        WebSocketSession ghost = mockSession();
        utils.addSession(SessionKeys.WEDDING_SHOW.name(), ghost);
        makeSilent(utils, ghost, 130_000L);

        var pair = utils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "推送音乐", "{}",
                DefinedCode.MUSIC_PUSH);

        assertThat(pair.getLeft()).isEqualTo(-1);   // 没有一个真正活着的屏
    }

    /** 把某连接的「最近说话时刻」拨到 silentMs 毫秒之前，模拟它已经静默很久 */
    @SuppressWarnings("unchecked")
    private void makeSilent(SessionManagerUtils utils, WebSocketSession session, long silentMs) {
        var seen = (Map<WebSocketSession, Long>) ReflectionTestUtils.getField(utils, "lastSeenAt");
        assertThat(seen).isNotNull();
        seen.put(session, System.currentTimeMillis() - silentMs);
    }
}
