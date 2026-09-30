package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 大屏当前状态，供管理台「大屏控制」页展示与决策（字段按 docs/06 §4.5 契约）。
 *
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class ScreenStatusDto {
    /** 当前连着的现场大屏连接数；0 表示大屏没打开或已断线 */
    private int online;
    /** 预览窗连接数（管理台「大屏实时预览」iframe，{@code role=preview}）；不计入 {@link #online} */
    private int previews;
    /** 观众弹幕是否开放（运行时开关，可在管理台一键切换） */
    private boolean bulletEnabled;
    /** 配置文件中弹幕的初始值，管理台用它做「恢复默认」 */
    private boolean bulletEnabledDefault;
    /** 当前活动 code，方便核对大屏与小程序是否指向同一场 */
    private String activityCode;
    /** 大屏上正在展示的公告内容；空表示没有公告 */
    private String announce;
    /** 大屏是否正在展示中奖名单 */
    private boolean winnersShowing;
    /** 大屏是否已设置访问密码（密码本身绝不下发） */
    private boolean screenPasswordSet;
    /** 大屏的 WebSocket 地址，管理台直接展示给使用者排查 */
    private String wsPath;
    /**
     * 控制器生命周期：{@code ACTIVE}（有消费者/宽限期内）/ {@code IDLE}（无消费者、停摆省资源）
     * / {@code FROZEN}（IDLE 持续超长，深夜 / 非婚期）。
     * 由 {@code ScreenClockService} 按大屏在线台数与控制台心跳推导（docs/08 §8.3 SC3-BE-1）；
     * 一期为静态 {@code ACTIVE}，三期起为真实值。未装配时钟时回落 {@code ACTIVE}。
     */
    private String lifecycle;
    /**
     * 照片墙当前停在第几张（0 起，管理台显示时 +1）；-1 表示还没有进度上报 / 控制器未就绪。
     * 三期起由大屏上行 code 9 真实驱动（{@code SiteRuntimeState.Live.screenProgress}）。
     */
    private int photoIndex = -1;
    /**
     * 大屏资源缓存进度（JSON：{cached, total, caching, preview, ts}）；空串表示暂无上报。
     * 三期起生效：{@code cache-sync} 先置「同步中」占位，大屏预取时经上行 code 17 回报，
     * {@code cache-clear} 清空。
     */
    private String cacheState;
}
