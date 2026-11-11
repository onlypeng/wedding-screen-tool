package vip.maosi.weddingServer.service.game;

import lombok.val;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.dto.CatchStateDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.service.SitePublicConfigService;

import java.util.ArrayList;
import java.util.Comparator;

/**
 * 接福气：司仪开一轮，大屏与手机上飘落福袋，宾客点中一个记一分，大屏实时出福气榜。
 *
 * <h3>与摇一摇的区别（别做成「换皮摇一摇」）</h3>
 * 摇一摇比的是体力（摇得多），接福气比的是眼手配合（点得准），
 * 而且它是<b>纯司仪开轮</b>：默认不开 —— 婚礼上没有「随时开始接福气」这种需求，
 * 它是「敬酒间隙暖场」这类明确环节里的一次性玩法。
 *
 * <p>手机上飘落的福袋由<b>客户端自己生成</b>（不走网络）：一轮 30 秒里每个客户端
 * 会飘出几十个福袋，若由服务端下发位置，全员几百人就是每秒几万条消息。
 * 服务端只认「你点中了几个」这个结果，并按 {@value #MAX_DELTA} 夹取单次增量、按
 * {@value #MAX_PER_ROUND} 夹取单轮上限 —— 客户端改包狂点也只能到上限。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Slf4j
@Service
public class CatchService extends AbstractRoundGameService<CatchStateDto> {

    /** 默认单轮时长（秒） */
    public static final int DEFAULT_SEC = 30;
    private static final int MIN_SEC = 10;
    private static final int MAX_SEC = 180;

    /** 单次上报允许的最大增量：一次点中好几个是正常的，但一次报 200 个一定是改包 */
    public static final int MAX_DELTA = 10;

    /** 单人单轮上限：正常宾客 30 秒点不了这么多 */
    public static final long MAX_PER_ROUND = 500L;

    @Autowired(required = false)
    SiteConfigProp siteConfigProp;
    @Autowired(required = false)
    SitePublicConfigService sitePublicConfigService;
    @Autowired(required = false)
    SiteRuntimeState siteRuntimeState;

    private volatile int roundSec = DEFAULT_SEC;

    @Override
    protected DefinedCode code() {
        return DefinedCode.CATCH;
    }

    @Override
    protected String gameName() {
        return "接福气";
    }

    @Override
    protected boolean enabled() {
        boolean siteOn = sitePublicConfigService != null
                ? sitePublicConfigService.effectiveFeatures().isCatchGame()
                : siteConfigProp == null || siteConfigProp.getFeatures().isCatchGame();
        if (!siteOn) return false;
        return siteRuntimeState == null || siteRuntimeState.isCatchEnabled();
    }

    @Override
    protected int roundSeconds() {
        return Math.min(Math.max(roundSec, MIN_SEC), MAX_SEC);
    }

    // ==================================================================
    //  司仪操作
    // ==================================================================

    /** 开一轮（司仪设时长；非正数用 {@value #DEFAULT_SEC}） */
    public HostAction<CatchStateDto> start(Integer sec) {
        int safeSec = sec == null || sec <= 0 ? DEFAULT_SEC : Math.min(Math.max(sec, MIN_SEC), MAX_SEC);
        return startByHost(() -> roundSec = safeSec);
    }

    /** 结束本轮（立刻结算，不等倒计时） */
    public HostAction<CatchStateDto> stop() {
        return stopByHost();
    }

    // ==================================================================
    //  宾客参与
    // ==================================================================

    /** 进入页面报到 */
    public CatchStateDto join(String openid) {
        if (!enabled()) return state();
        synchronized (lock) {
            if (!hasRound()) return state(); // 司仪还没开这一轮
        }
        if (openid != null && !openid.isEmpty()) ensureEntry(openid);
        return state();
    }

    /**
     * 上报「本段时间内点中了几个」。
     *
     * @param count 增量；非正数按 1 处理，超过 {@value #MAX_DELTA} 按上限夹取
     */
    public CatchStateDto report(String openid, Integer count) {
        if (!enabled()) return state();
        if (openid == null || openid.isEmpty()) return state();
        synchronized (lock) {
            if (!running()) return state();
            val entry = ensureEntry(openid);
            if (entry == null) return state();
            int delta = count == null || count <= 0 ? 1 : Math.min(count, MAX_DELTA);
            if (entry.count < MAX_PER_ROUND) {
                entry.count = Math.min(MAX_PER_ROUND, entry.count + delta);
                entry.ts = now();
                markDirty();
            }
        }
        return state();
    }

    // ==================================================================
    //  快照
    // ==================================================================

    @Override
    protected CatchStateDto snapshotLocked(long now) {
        val dto = new CatchStateDto()
                .setRoundId(roundId())
                .setRunning(running())
                .setEnabled(enabled())
                .setStartAt(startAt())
                .setEndAt(endAt())
                .setServerTs(now)
                .setDurationSec(roundSeconds());

        val sorted = new ArrayList<Entry>();
        long total = 0L;
        for (val e : entries.values()) {
            if (e.count > 0) sorted.add(e);
            total += e.count;
        }
        sorted.sort(Comparator.comparingLong((Entry e) -> e.count).reversed());
        val rows = new ArrayList<CatchStateDto.Row>(Math.min(sorted.size(), TOP_N));
        for (int i = 0; i < sorted.size() && i < TOP_N; i++) {
            val e = sorted.get(i);
            rows.add(new CatchStateDto.Row()
                    .setRank(i + 1)
                    .setNickName(e.nickName)
                    .setAvatarUrl(e.avatarUrl)
                    .setCount(e.count));
        }
        return dto.setRanking(rows)
                .setTotal(entries.size())
                .setTotalCount(total)
                .setActive(!rows.isEmpty());
    }

    @Scheduled(fixedDelay = AbstractRoundGameService.PUBLISH_INTERVAL_MS)
    @Override
    public void tick() {
        super.tick();
    }
}
