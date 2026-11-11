package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.ArrayList;
import java.util.List;

/**
 * 摇一摇轮次的实时状态（{@link vip.maosi.weddingServer.response.DefinedCode#SHAKE} 的载荷）。
 *
 * <p><b>为什么是「轮次」而不是「一场一榜」</b>：婚礼宾客是陆陆续续到的，
 * 只做一轮的话要么开得太早（人没到齐）要么太晚（菜都上完了）。改成自动循环的短轮次
 * （默认 30 秒一轮）后，任何时刻进来的宾客都能立刻参与、立刻在榜上看到自己，
 * 司仪也不需要盯着后台按开始 —— 「等待期间消磨时间」这个诉求正是这么满足的。
 *
 * <p><b>隐私</b>：榜单只带昵称与头像，<b>绝不含 openid</b>。大屏是给全场看的。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Data
@Accessors(chain = true)
public class ShakeStateDto {

    /** 轮次序号（从 1 开始，每轮 +1）；小程序据此判断「是不是换轮了，要重置本地计数」 */
    private long roundId;

    /** 本轮是否还在进行中（false = 刚结束、处于结算展示期） */
    private boolean running;

    /**
     * 摇一摇功能当前是否开放（站点开关 {@code features.shakeGame}）。
     *
     * <p>单独给一个字段而不是让客户端靠 {@code running=false} 去猜：这两件事的客户端表现完全不同 ——
     * 「结算期」要显示上一轮榜单并倒计到下一轮，而「已关闭」要收起玩法、说明原因。
     * 客户端每 2 秒拉一次 {@code /shake/state} 就能跟上开关变化。
     */
    private boolean enabled = true;

    /**
     * 是否处于<b>手动开轮</b>模式（司仪点「开始新一轮」才开）。
     *
     * <p>客户端拿它是为了把话说对：{@code running=false} 在两种模式下含义不同 ——
     * 自动模式是「本轮结束，马上开始下一轮」，手动模式是「等司仪喊开始」。
     * 只看 {@code running} 就会在手动模式下给宾客一句永远兑现不了的承诺。
     *
     * <p>注意它<b>不参与</b>「能不能摇」：那是 {@code enabled}（站点 ∧ 现场）。
     */
    private boolean manual;

    /**
     * 是否有值得展示的数据（本轮有人摇过）。
     *
     * <p>大屏据此决定显隐：静默的婚礼现场不该常年挂着一张空榜，
     * 而「有人摇就自动出现」让司仪完全不必操心这个开关。
     */
    private boolean active;

    /** 本轮开始时刻（epoch 毫秒） */
    private long startAt;

    /** 本轮结束时刻（epoch 毫秒） */
    private long endAt;

    /** 服务端当前时刻（epoch 毫秒）——客户端据此校正本机时钟差，倒计时不受客户端时间影响 */
    private long serverTs;

    /** 本轮时长（秒），来自配置 */
    private int durationSec;

    /** 本轮参与人数（去重后的宾客数） */
    private int total;

    /** 本轮总摇动次数 */
    private long totalCount;

    /** 榜单（按次数倒序，只带前 N 名） */
    private List<Row> ranking = new ArrayList<>();

    /** 榜单的一行 */
    @Data
    @Accessors(chain = true)
    public static class Row {
        /** 名次（1 起） */
        private int rank;
        /** 昵称 */
        private String nickName;
        /** 头像直链；空 = 大屏用默认头像 */
        private String avatarUrl;
        /** 本轮摇动次数 */
        private long count;
    }
}
