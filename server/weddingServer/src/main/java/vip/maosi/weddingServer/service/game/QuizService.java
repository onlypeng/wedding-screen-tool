package vip.maosi.weddingServer.service.game;

import lombok.val;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.dto.QuizStateDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.service.SitePublicConfigService;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * 默契问答：司仪出题，全场在手机上抢答，大屏按「谁先答对」出榜。
 *
 * <h3>为什么它必须是「司仪开题」而不是随时可玩</h3>
 * 问答要有题目。题从哪儿来、什么时候问、问完要不要念正确答案，都只有现场的人知道 ——
 * 做成「自动出题 + 自动翻页」就变成背景板了。所以：司仪在控制台输题 → 点开始 →
 * 全场作答 → 到点自动结算 → 榜单冻结 → 司仪念名次 → 点「公布答案」让大屏标出正确项。
 *
 * <h3>三条容易被绕过的规则，都强制在服务端</h3>
 * <ul>
 *   <li><b>答案下标不下发</b>：{@code revealed=false} 时 {@code answerIndex} 恒为 -1。
 *       下发等于把答案递到客户端手里，「看包改包」就能秒答。</li>
 *   <li><b>未开局 / 已结束不收答案</b>：倒计时外面交的答案一律丢弃 ——
 *       否则「司仪还没喊开始就有人满分」会直接毁掉这一轮。</li>
 *   <li><b>一人只记一次</b>：重复作答不会覆盖、也不会累加（改包刷榜无效）。</li>
 * </ul>
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Slf4j
@Service
public class QuizService extends AbstractRoundGameService<QuizStateDto> {

    /** 默认单轮时长（秒）：问答要留思考时间，比摇一摇长 */
    public static final int DEFAULT_SEC = 45;
    private static final int MIN_SEC = 10;
    private static final int MAX_SEC = 180;

    /** 司仪没设题时的兜底题：宾客都能猜、司仪一看就知道要改成自己那场的内容 */
    private static final String DEFAULT_QUESTION = "你觉得，当年是谁先表的白？";
    private static final List<String> DEFAULT_OPTIONS = List.of("新郎", "新娘");

    @Autowired(required = false)
    SiteConfigProp siteConfigProp;
    @Autowired(required = false)
    SitePublicConfigService sitePublicConfigService;
    @Autowired(required = false)
    SiteRuntimeState siteRuntimeState;

    private String question = DEFAULT_QUESTION;
    private List<String> options = new ArrayList<>(DEFAULT_OPTIONS);
    private int answerIndex = 0;
    private volatile boolean revealed = false;
    private volatile int roundSec = DEFAULT_SEC;

    @Override
    protected DefinedCode code() {
        return DefinedCode.QUIZ;
    }

    @Override
    protected String gameName() {
        return "默契问答";
    }

    @Override
    protected boolean enabled() {
        boolean siteOn = sitePublicConfigService != null
                ? sitePublicConfigService.effectiveFeatures().isQuizGame()
                : siteConfigProp == null || siteConfigProp.getFeatures().isQuizGame();
        if (!siteOn) return false;
        return siteRuntimeState == null || siteRuntimeState.isQuizEnabled();
    }

    @Override
    protected int roundSeconds() {
        return Math.min(Math.max(roundSec, MIN_SEC), MAX_SEC);
    }

    // ==================================================================
    //  司仪操作
    // ==================================================================

    /**
     * 开一轮新题。
     *
     * @param q       题目；空串表示沿用上一题（司仪只想再问一次）
     * @param opts    选项（2~4 个）；为空表示沿用上一题的选项
     * @param answer  正确选项下标；越界时按 0 处理
     * @param sec     本轮时长（秒）；非正数表示用 {@value #DEFAULT_SEC}
     */
    public HostAction<QuizStateDto> start(String q, List<String> opts, Integer answer, Integer sec) {
        val safeQuestion = (q == null || q.trim().isEmpty()) ? question : q.trim();
        val safeOptions = (opts == null || opts.isEmpty()) ? new ArrayList<>(options) : new ArrayList<>(opts);
        int safeAnswer = answer == null ? 0 : Math.max(0, Math.min(answer, safeOptions.size() - 1));
        int safeSec = sec == null || sec <= 0 ? DEFAULT_SEC : Math.min(Math.max(sec, MIN_SEC), MAX_SEC);
        return startByHost(() -> {
            question = safeQuestion;
            options = safeOptions;
            answerIndex = safeAnswer;
            revealed = false;
            roundSec = safeSec;
        });
    }

    /** 公布答案（大屏把正确项标出来）。未开局时无意义但也不报错，便于司仪随手点 */
    public HostAction<QuizStateDto> reveal() {
        synchronized (lock) {
            revealed = true;
        }
        markDirty();
        return new HostAction<>(true, "已公布答案", state());
    }

    /** 结束本轮 */
    public HostAction<QuizStateDto> stop() {
        return stopByHost();
    }

    // ==================================================================
    //  宾客参与
    // ==================================================================

    /** 进入页面报到（预热昵称头像） */
    public QuizStateDto join(String openid) {
        if (!enabled()) return state();
        synchronized (lock) {
            if (!hasRound()) return state(); // 司仪还没开题，谁也不该出现在人数里
        }
        if (openid != null && !openid.isEmpty()) ensureEntry(openid);
        return state();
    }

    /**
     * 提交答案。
     *
     * @param openid 身份（取自 JWT）
     * @param index  所选选项下标
     * @return 当前状态（小程序据此显示「答对了 / 再想想」与自己有没有上榜）
     */
    public QuizStateDto answer(String openid, Integer index) {
        if (!enabled()) return state();
        if (openid == null || openid.isEmpty()) return state();
        val now = now();
        val pick = index == null ? -1 : index;
        synchronized (lock) {
            // 未开局（司仪还没点开始）或本轮已结束：不收。
            // 收了会出现「倒计时外面交的答案也算数」，这一轮就废了。
            if (!running()) return state();
            val entry = ensureEntry(openid);
            if (entry == null) return state();
            // 一人只记一次：改包反复提交既不会覆盖也不会累加
            if (entry.ts != 0L) return state();
            entry.option = pick;
            entry.ts = now;
            if (pick == answerIndex) {
                entry.count = 1; // 1 = 答对
                markDirty();
            }
        }
        return state();
    }

    // ==================================================================
    //  快照
    // ==================================================================

    @Override
    protected QuizStateDto snapshotLocked(long now) {
        val dto = new QuizStateDto()
                .setRoundId(roundId())
                .setRunning(running())
                .setEnabled(enabled())
                .setStartAt(startAt())
                .setEndAt(endAt())
                .setServerTs(now)
                .setDurationSec(roundSeconds())
                .setQuestion(question)
                .setOptions(new ArrayList<>(options))
                .setRevealed(revealed)
                // 未公布答案前一律 -1：答案不能出现在下发载荷里（见类注释）
                .setAnswerIndex(revealed ? answerIndex : -1);

        val sorted = new ArrayList<Entry>();
        int correct = 0;
        for (val e : entries.values()) {
            if (e.count > 0) {
                sorted.add(e);
                correct++;
            }
        }
        // 先答对的排前面：比的是谁先想出来，而不是谁答得更「对」
        sorted.sort(Comparator.comparingLong((Entry e) -> e.ts));
        val rows = new ArrayList<QuizStateDto.Row>(Math.min(sorted.size(), TOP_N));
        for (int i = 0; i < sorted.size() && i < TOP_N; i++) {
            val e = sorted.get(i);
            val usedSec = startAt() > 0 ? Math.max(0, e.ts - startAt()) / 1000.0 : 0.0;
            rows.add(new QuizStateDto.Row()
                    .setRank(i + 1)
                    .setNickName(e.nickName)
                    .setAvatarUrl(e.avatarUrl)
                    .setSeconds(Math.round(usedSec * 10) / 10.0));
        }
        return dto.setRanking(rows)
                .setTotal(entries.size())
                .setCorrectCount(correct)
                .setActive(!rows.isEmpty() || entries.size() > 0);
    }

    @Override
    protected void onResetLocked() {
        revealed = false;
    }

    @Scheduled(fixedDelay = AbstractRoundGameService.PUBLISH_INTERVAL_MS)
    @Override
    public void tick() {
        super.tick();
    }
}
