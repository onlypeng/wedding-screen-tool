package vip.maosi.weddingServer.config;

import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.standard.ServerEndpointExporter;
import org.springframework.web.socket.server.standard.ServletServerContainerFactoryBean;
import vip.maosi.weddingServer.handler.WeddingShowBulletHandler;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    @Autowired
    WeddingShowBulletHandler weddingShowBulletHandler;

    @Bean
    public ServerEndpointExporter serverEndpointExporter() {
        return new ServerEndpointExporter();
    }

    /**
     * 会话空闲上限（毫秒）：给「半死」连接兜底。
     *
     * <p>现场屏掉线有两种形态，处理方式不一样：
     * <ol>
     *   <li><b>进程被杀 / 拔网线</b>——对端回 RST，随后某次写或读会报传输错误，
     *       由 {@link vip.maosi.weddingServer.handler.WeddingShowBulletHandler#handleTransportError}
     *       摘除；</li>
     *   <li><b>断电 / NAT 静默丢包 / 平板休眠</b>——<b>没有 RST</b>，写会一直「成功」地进入内核
     *       发送缓冲区，传输错误要等很久才出现。</li>
     * </ol>
     *
     * <p>这里设上限让容器对空闲连接发 ping（<b>浏览器会自动回 pong</b>，协议层行为，
     * 不需要任何前端代码，旧大屏也适用），活着的不受影响、回不上来的被关掉。
     *
     * <p><b>实测提醒（重要）</b>：这项只能算兜底。服务端自己每几秒就广播一次快照，
     * 而这些写操作会把连接的「活跃」一直刷新 —— 实测掉线屏在持续广播下 180 秒都没被收掉，
     * 一旦停掉广播则 40 秒内就干净了。所以<b>在线台数的权威判定不靠它</b>，
     * 而是靠「多久没收到上行」的活跃窗口（见 {@code SessionManagerUtils}），
     * 配合客户端 20 秒一次的 {@code code 18} 心跳。
     *
     * <p>取值 75 秒：远大于现场正常的空闲间隔，又足够短到让「断电的屏」在一两分钟内消失。
     */
    @Bean
    public ServletServerContainerFactoryBean createWebSocketContainer() {
        val container = new ServletServerContainerFactoryBean();
        container.setMaxSessionIdleTimeout(75_000L);
        return container;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(weddingShowBulletHandler, "/ws/weddingShow")
                .setAllowedOrigins("*");
    }


}
