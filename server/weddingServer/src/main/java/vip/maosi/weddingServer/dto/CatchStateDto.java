package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.ArrayList;
import java.util.List;

/**
 * 接福气的当前状态（{@code GET /catch/state}，WS code 25）。
 *
 * <p>玩法：司仪开一轮，大屏与手机上飘落福袋，宾客点中一个记一分，
 * 服务端按分数实时排行，到点自动结算、榜单冻结等司仪宣布。
 *
 * <p><b>计分权威在服务端</b>：客户端上报的是「我点中了几个」，服务端会夹单次增量上限。
 * 客户端改包狂点也只能到上限，刷不爆榜单。
 */
@Data
@Accessors(chain = true)
public class CatchStateDto {

    private long roundId;
    private boolean running;
    private boolean enabled;
    private long startAt;
    private long endAt;
    private long serverTs;
    private int durationSec;

    /** 参与人数 */
    private int total;
    /** 全场接到的福袋总数 */
    private long totalCount;
    /** 福气榜（按接到个数倒序，最多 {@code TOP_N} 条） */
    private List<Row> ranking = new ArrayList<>();
    /** 榜上有人 */
    private boolean active;

    /** 榜单的一行 */
    @Data
    @Accessors(chain = true)
    public static class Row {
        private int rank;
        private String nickName;
        private String avatarUrl;
        /** 接到的福袋个数 */
        private long count;
    }
}
