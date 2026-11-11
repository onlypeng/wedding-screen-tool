package vip.maosi.weddingServer.service.game;

import lombok.val;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.dto.VoteStateDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.service.SitePublicConfigService;

/**
 * 心动投票：司仪发起一个新人向的二选一，宾客各投一票，大屏实时出两根柱子。
 *
 * <h3>它是三款里最「不比手速」的一款，也正因如此最好用</h3>
 * 摇一摇与接福气都需要宾客持续操作，敬酒 / 致辞间隙其实没人愿意低头猛点屏幕。
 * 投票只要按一下，而且结果本身就在制造话题（「居然有 40% 的人押新郎做饭」），
 * 冷场时最好使。
 *
 * <h3>允许改票</h3>
 * 现场点错很常见，而且「看着对面涨上去忍不住改投」本身就是乐趣。以最后一次为准：
 * 改票时先把旧票从原阵营扣掉再加到新阵营，计数不会虚高
 * （只加不扣的话，一个人反复横跳就能把总数刷上天）。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Slf4j
@Service
public class VoteService extends AbstractRoundGameService<VoteStateDto> {

    /** 默认单轮时长（秒）：投票不需要太多时间，但得留给大家掏手机 */
    public static final int DEFAULT_SEC = 60;
    private static final int MIN_SEC = 10;
    private static final int MAX_SEC = 300;

    /** 司仪没设题时的兜底话题 */
    private static final String DEFAULT_QUESTION = "婚后的第一顿饭，你猜是谁做？";
    private static final String DEFAULT_A = "新郎";
    private static final String DEFAULT_B = "新娘";

    @Autowired(required = false)
    SiteConfigProp siteConfigProp;
    @Autowired(required = false)
    SitePublicConfigService sitePublicConfigService;
    @Autowired(required = false)
    SiteRuntimeState siteRuntimeState;

    private String question = DEFAULT_QUESTION;
    private String optionA = DEFAULT_A;
    private String optionB = DEFAULT_B;
    private volatile boolean revealed = false;
    private volatile int roundSec = DEFAULT_SEC;

    @Override
    protected DefinedCode code() {
        return DefinedCode.VOTE;
    }

    @Override
    protected String gameName() {
        return "心动投票";
    }

    @Override
    protected boolean enabled() {
        boolean siteOn = sitePublicConfigService != null
                ? sitePublicConfigService.effectiveFeatures().isVoteGame()
                : siteConfigProp == null || siteConfigProp.getFeatures().isVoteGame();
        if (!siteOn) return false;
        return siteRuntimeState == null || siteRuntimeState.isVoteEnabled();
    }

    @Override
    protected int roundSeconds() {
        return Math.min(Math.max(roundSec, MIN_SEC), MAX_SEC);
    }

    // ==================================================================
    //  司仪操作
    // ==================================================================

    /** 发起一轮投票（话题 / 两个选项可留空沿用上一轮） */
    public HostAction<VoteStateDto> start(String q, String a, String b, Integer sec) {
        val safeQ = (q == null || q.trim().isEmpty()) ? question : q.trim();
        val safeA = (a == null || a.trim().isEmpty()) ? optionA : a.trim();
        val safeB = (b == null || b.trim().isEmpty()) ? optionB : b.trim();
        int safeSec = sec == null || sec <= 0 ? DEFAULT_SEC : Math.min(Math.max(sec, MIN_SEC), MAX_SEC);
        return startByHost(() -> {
            question = safeQ;
            optionA = safeA;
            optionB = safeB;
            revealed = false;
            roundSec = safeSec;
        });
    }

    /**
     * 结束并公布结果（不等倒计时）。
     *
     * <p>到点自动结算时也会公布（见 {@link #onSettleLocked()}）：投票没有「答案」可藏，
     * 结束那一刻就该让大屏高亮赢的那根柱子，不该让司仪再点一次。
     */
    public HostAction<VoteStateDto> stop() {
        return stopByHost();
    }

    // ==================================================================
    //  宾客参与
    // ==================================================================

    /** 进入页面报到 */
    public VoteStateDto join(String openid) {
        if (!enabled()) return state();
        synchronized (lock) {
            if (!hasRound()) return state();
        }
        if (openid != null && !openid.isEmpty()) ensureEntry(openid);
        return state();
    }

    /**
     * 投票（0 = A，1 = B；可改投，以最后一次为准）。
     */
    public VoteStateDto pick(String openid, Integer index) {
        if (!enabled()) return state();
        if (openid == null || openid.isEmpty()) return state();
        int side = index != null && index == 1 ? 1 : 0;
        synchronized (lock) {
            if (!running()) return state();
            val entry = ensureEntry(openid);
            if (entry == null) return state();
            if (entry.ts != 0L && entry.option == side) return state(); // 重复投同一边：空操作
            entry.option = side;
            entry.count = 1;   // 1 = 已投（用于「已投票人数」口径）
            entry.ts = now();
            markDirty();
        }
        return state();
    }

    // ==================================================================
    //  快照
    // ==================================================================

    @Override
    protected VoteStateDto snapshotLocked(long now) {
        long a = 0L;
        long b = 0L;
        for (val e : entries.values()) {
            if (e.ts == 0L) continue;
            if (e.option == 1) b++;
            else a++;
        }
        return new VoteStateDto()
                .setRoundId(roundId())
                .setRunning(running())
                .setEnabled(enabled())
                .setStartAt(startAt())
                .setEndAt(endAt())
                .setServerTs(now)
                .setDurationSec(roundSeconds())
                .setQuestion(question)
                .setOptionA(optionA)
                .setOptionB(optionB)
                .setCountA(a)
                .setCountB(b)
                .setTotalCount(a + b)
                .setActive(a + b > 0)
                .setRevealed(revealed);
    }

    /** 到点结算即公布：投票的结果不需要「再点一次才揭晓」 */
    @Override
    protected void onSettleLocked() {
        revealed = true;
        markDirty();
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
