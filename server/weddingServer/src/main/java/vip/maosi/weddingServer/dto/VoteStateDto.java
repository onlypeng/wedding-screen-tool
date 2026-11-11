package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

/**
 * 心动投票的当前状态（{@code GET /vote/state}，WS code 26）。
 *
 * <p>玩法：司仪发起一个新人向的二选一（「婚后第一顿饭谁做？」A 新郎 / B 新娘），
 * 宾客各投一票，大屏实时出两侧的比例柱状图，司仪结束并公布结果。
 *
 * <p><b>为什么只做二选一</b>：婚礼现场是没有耐心读选项的，
 * 两个选项在手机上是一屏两块、在大屏上是两根柱子 —— 一眼就懂，也最容易起哄。
 * 多选会把「站队」的戏剧性稀释掉。
 *
 * <p><b>为什么允许改票</b>：现场经常点错，而且「看着对面涨上去忍不住改投」本身就是乐趣。
 * 以最后一次为准，计数不会虚高。
 */
@Data
@Accessors(chain = true)
public class VoteStateDto {

    private long roundId;
    private boolean running;
    private boolean enabled;
    private long startAt;
    private long endAt;
    private long serverTs;
    private int durationSec;

    /** 投票话题；未开局时为空串 */
    private String question = "";
    /** 选项 A 文案 */
    private String optionA = "";
    /** 选项 B 文案 */
    private String optionB = "";

    /** A 的票数 */
    private long countA;
    /** B 的票数 */
    private long countB;
    /** 总票数 */
    private long totalCount;
    /** 有人投过票 */
    private boolean active;

    /** 是否已公布结果（公布后大屏把赢的那根柱子高亮） */
    private boolean revealed;
}
