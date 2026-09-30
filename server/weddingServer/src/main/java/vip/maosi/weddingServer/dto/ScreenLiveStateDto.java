package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 管理台「大屏正在播放」实时快照（docs/08 §8.3 SC3-BE-2），由
 * {@code GET /admin/api/screen/live-state} 下发，管理台 1 秒轻量轮询。
 *
 * <p><b>为什么单列一个端点</b>：管理台的状态有两条通道——WS {@code code 20}（事件驱动）
 * 与 HTTP 轮询（降级）。前者要求 WS 在线；后者此前只能拉 {@code GET /screen/status}，
 * 但它同时含公告、中奖、弹幕、密码等一堆「重」字段。进度类信息（音乐 / 视频 / 照片墙）
 * 变化频繁，用一条<b>只带瞬态字段</b>的轻量接口轮询，成本远低于反复拉整份 status，
 * 也与参考实现 {@code /admin/api/screen/live-state} 的语义一致。
 *
 * <p>四个字段都是大屏 WS 上报的瞬态数据或由其派生，<b>不持久化</b>；空串表示暂无上报。
 *
 * @author Alex（工程师，SC3-BE-2）
 */
@Data
@Accessors(chain = true)
public class ScreenLiveStateDto {

    /** 大屏背景音乐播放状态（JSON：{name, current, duration, playing, stopped, ts}）；空串 = 暂无 */
    private String screenMusicState;

    /** 大屏视频播放状态（JSON 结构同上）；空串 = 暂无 */
    private String screenVideoState;

    /** 照片墙最新进度（JSON：{hash, index, fx, ts}，来自上行 code 9）；空串 = 暂无 */
    private String screenProgress;

    /**
     * 照片墙当前停在第几张（0 起）；{@code -1} = 还没有进度上报。
     * 由 {@link #screenProgress} 解析而来，与 {@code GET /screen/status} 的
     * {@code photoIndex} <b>同源同值</b>，方便管理台无需解析 JSON 即可高亮当前张。
     */
    private int photoIndex = -1;

    /** 控制器生命周期：ACTIVE / IDLE / FROZEN（与 {@code GET /screen/status} 同源同值） */
    private String lifecycle;
}
