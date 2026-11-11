package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.ArrayList;
import java.util.List;

/**
 * 默契问答的当前状态（{@code GET /quiz/state} 的返回，也是 WS code 24 推送的内容）。
 *
 * <p><b>为什么答案下标不下发</b>：{@code answerIndex} 一旦下发到客户端，
 * 「看包改包」就能直接拿到正确答案，抢答就失去了意义 —— 所以只有
 * {@code revealed=true}（司仪公布答案）之后才带出来，让大屏能把正确项标绿。
 *
 * <p><b>榜单按「答对先后」排而不是按分数</b>：问答比的是谁先想出来，
 * 排序键是 {@code ts}（服务端收到的时刻），客户端时间不可信。
 */
@Data
@Accessors(chain = true)
public class QuizStateDto {

    /** 第几轮（0 = 尚未开局） */
    private long roundId;
    /** true = 本轮进行中，可以作答 */
    private boolean running;
    /** 是否开放（站点开关 ∧ 现场开关）；false 时小程序收起玩法 */
    private boolean enabled;
    /** 本轮开始时刻（epoch 毫秒，服务端时钟） */
    private long startAt;
    /** 本轮结束时刻 */
    private long endAt;
    /** 服务端当前时刻：客户端据此校正本机时钟后算倒计时 */
    private long serverTs;
    /** 本轮时长（秒） */
    private int durationSec;

    /** 题目；未开局时为空串 */
    private String question = "";
    /** 选项（2~4 个） */
    private List<String> options = new ArrayList<>();
    /** 是否已公布答案（公布后 {@code answerIndex} 才有意义） */
    private boolean revealed;
    /** 正确选项下标；{@code revealed=false} 时恒为 -1 */
    private int answerIndex = -1;

    /** 参与人数（进过页面就算） */
    private int total;
    /** 答对人数 */
    private int correctCount;
    /** 答对榜单（按先后，最多 {@code TOP_N} 条） */
    private List<Row> ranking = new ArrayList<>();
    /** 榜上有人（大屏据此决定要不要显示这一层） */
    private boolean active;

    /** 榜单的一行 */
    @Data
    @Accessors(chain = true)
    public static class Row {
        /** 名次，从 1 起 */
        private int rank;
        private String nickName;
        private String avatarUrl;
        /** 用了几秒答对（服务端时钟算的，客户端时间不参与） */
        private double seconds;
    }
}
