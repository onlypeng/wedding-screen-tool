package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.ShakeStateDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.service.wx.WXService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 摇一摇：全场一起摇手机、大屏实时榜单的集体游戏。
 *
 * <h3>两种开轮模式（默认自动，可切手动）</h3>
 * 婚礼宾客是陆续到的：做成一整场一轮，开早了人没到齐、开晚了菜都上完了。
 * 所以默认走<b>自动循环</b>（30 秒一轮，结束自动开下一轮）：
 * <ul>
 *   <li>任何时刻进来的宾客点开就能参与，立刻在榜上看到自己；</li>
 *   <li>司仪零操作 —— 不摇就没人上榜，大屏自然安静（{@code active=false} 时大屏不显示）；</li>
 *   <li>一轮只算一轮的成绩，不会出现「先到的人积攒半小时谁也比不过」。</li>
 * </ul>
 * 但「游戏环节」需要明确的开始 / 结束仪式感：司仪喊完规则才起倒计时，到点停下宣布名次，
 * 而不是榜单自己翻页。于是另有<b>手动模式</b>（{@code SiteRuntimeState.shakeManual}）：
 * 轮次只在司仪点「开始新一轮」时开，到点结算后<b>停住</b>等下一次点击，不再自动开下一轮。
 *
 * <p><b>手动 ≠ 不受控</b>：手动模式只决定「谁来开局」，能不能摇仍由
 * {@link #shakeEnabled()}（站点 ∧ 现场）决定 —— 现场开关一关，照样收摊、停止计数。
 *
 * <p><b>默认必须是自动</b>：改成默认手动，已部署的现场会「突然不自动开轮」——
 * 司仪不知道要按按钮，宾客只看到榜单一直不动，而服务端一切正常（最难查的那类故障）。
 *
 * <h3>广播策略（关键，别改成「有上报就推」）</h3>
 * 摇动是高频事件：30 秒里几百人各摇几十次。若每条上报都推一次快照，
 * 大屏会被推送压垮（而且 {@code ScreenSnapshotDto.rev} 会被刷到天上去）。
 * 因此本服务是<b>聚合器</b>：上报只改内存计数，由 {@link #tick()} 按
 * {@value #PUBLISH_INTERVAL_MS}ms 节流、且「有变化才推」，并走独立通道
 * {@link DefinedCode#SHAKE} —— <b>不进大屏快照</b>。
 *
 * <p>客户端不做任何计数权威：次数以服务端为准，且单次增量与单轮总量都有上限
 * （客户端可被绕过，限制不能只写在小程序里）。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Slf4j
@Service
public class ShakeService {

    /** 榜单只推前 N 名：大屏一屏放得下，也避免把整场名单推来推去 */
    public static final int TOP_N = 10;

    /** 单次上报允许的最大增量（客户端按累计条数上报，一次报几十次是正常的） */
    public static final int MAX_DELTA = 30;

    /** 单人单轮的累计上限：超过就不再累加（防「改包一直摇」刷爆榜单） */
    public static final long MAX_PER_ROUND = 3000L;

    /** 节流窗口：最快多久推一次 */
    public static final long PUBLISH_INTERVAL_MS = 500L;

    /**
     * 心跳式重播间隔（毫秒）：本轮进行中时，至少这么久要重推一次状态。
     *
     * <p><b>为什么必须有它</b>：广播没有回放。一块在「上一轮广播之后」才连上来的大屏
     * （刷新、重启、现场临时开预览窗）如果没有任何人再摇，就永远拿不到状态 ——
     * 表现为大屏上该有的榜单不出现。每 {@value}ms 重播一次，任何屏最多 2 秒就能对齐。
     * 代价是每 2 秒一条消息，相对一次婚礼的推送量可以忽略。
     */
    public static final long REFRESH_MS = 2000L;

    /** 一轮结束后的结算展示期（毫秒）：榜单冻结着给全场看几秒，再开下一轮 */
    public static final long FREEZE_MS = 6000L;

    /** 轮次时长兜底（秒），配置不合法时使用 */
    private static final int DEFAULT_ROUND_SECONDS = 30;

    /** 轮次时长允许区间（秒） */
    private static final int MIN_ROUND_SECONDS = 10;
    private static final int MAX_ROUND_SECONDS = 300;

    @Autowired(required = false)
    WXService wxService;
    @Autowired(required = false)
    SessionManagerUtils sessionManagerUtils;
    @Autowired(required = false)
    SiteConfigProp siteConfigProp;
    /**
     * 生效开关的来源（管理台覆盖值只合并进它，不回写配置对象）。
     *
     * <p>声明成 {@code required = false} 与本类其它依赖一致：单测直接 new 时不至于起不来。
     */
    @Autowired(required = false)
    SitePublicConfigService sitePublicConfigService;
    /**
     * 运行态：现场一键的「暂停 / 开放」开关（落库，重启后仍生效）。
     *
     * <p>{@code required = false} 与本类其它依赖一致：单测直接 new 时不至于起不来，
     * 此时按「运行态视为开放」处理，行为只受站点开关约束。
     */
    @Autowired(required = false)
    SiteRuntimeState siteRuntimeState;

    /** 轮次与计数全部在锁内推进，保证「结算」与「开新轮」不会交错发出半新半旧的状态 */
    private final Object lock = new Object();

    private long roundId = 0L;
    private long startAt = 0L;
    private long endAt = 0L;
    /** true = 本轮进行中；false = 处于结算展示期或尚未开局 */
    private boolean running = false;
    /** 结算展示期的结束时刻（running=false 时有效） */
    private long frozenUntil = 0L;

    /** openid → 本轮计数与展示信息 */
    private final Map<String, Entry> entries = new ConcurrentHashMap<>();

    /** 本轮结束后冻结的最终榜单（结算期照它渲染，开新轮时清空） */
    private List<ShakeStateDto.Row> frozenRanking = new ArrayList<>();

    /** 有变化待推送 */
    private volatile boolean dirty = false;
    private volatile long lastPublishAt = 0L;

    /**
     * 上一次认为已经同步给大屏的「开放」状态。
     *
     * <p><b>为什么需要它</b>：关闭时必须让大屏知道，但 {@link #resetToIdle()} 是幂等的
     * （已经空闲就不置 dirty）—— 于是「现场本来就没人摇、司仪顺手把开关关掉」这种最常见的情形
     * 反而一条消息都不发，那块屏会一直以为自己还开着。这里显式识别翻转并强制推一次。
     */
    private volatile boolean lastEnabled = true;

    /** 可注入时钟（单测用，避免 sleep 与真实等待） */
    private java.util.function.LongSupplier clock = System::currentTimeMillis;

    /** 单测替换时钟 */
    public void setClock(java.util.function.LongSupplier clock) {
        this.clock = clock == null ? System::currentTimeMillis : clock;
    }

    // ==================================================================
    //  对外：参与 / 上报 / 查状态
    // ==================================================================

    /**
     * 加入本轮（同时把用户资料预热进计数表，第一次上报就不必再查库）。
     *
     * @return 当前状态（小程序据此渲染倒计时与「本轮已摇 N 次」）
     */
    public ShakeStateDto join(String openid) {
        // 关闭时连轮次都不开：client 拿到的 state.enabled=false，页面据此收起玩法
        if (!shakeEnabled()) return state();
        ensureRunning(clock.getAsLong());
        if (!hasRound()) return state(); // 手动模式：司仪还没点开始，谁也不该出现在人数里
        if (openid != null && !openid.isEmpty()) {
            ensureEntry(openid);
        }
        return state();
    }

    /**
     * 上报摇动次数（增量）。
     *
     * @param openid 身份（取自 JWT）
     * @param count  本次上报的累计增量；非法值按 1 处理，超过 {@value #MAX_DELTA} 按上限夹取
     * @return 当前状态（小程序可据此刷新自己的名次）
     */
    public ShakeStateDto report(String openid, Integer count) {
        // 关闭时直接不计数。放在这里而不是只靠小程序隐藏页面：
        // 客户端可被绕过，限制必须由服务端强制（前端藏按钮等于没做）。
        if (!shakeEnabled()) return state();
        val now = clock.getAsLong();
        ensureRunning(now);
        // 手动模式「司仪还没点开始」：连计数项都不建。
        // 建了会让人数 / 次数在没开轮时就往上走，而榜单（frozenRanking）永远是空的 ——
        // 宾客看着自己「摇了 20 次」却不在榜上，只会以为游戏坏了。
        if (!hasRound()) return state();
        if (openid == null || openid.isEmpty()) return state();

        int delta = count == null || count <= 0 ? 1 : Math.min(count, MAX_DELTA);
        val entry = ensureEntry(openid);
        if (entry != null) {
            synchronized (lock) {
                // 超上限就不再累加：改包狂摇的人最多只能到上限，正常宾客很难摇到 3000 次
                if (entry.count < MAX_PER_ROUND) {
                    entry.count = Math.min(MAX_PER_ROUND, entry.count + delta);
                    dirty = true;
                }
            }
        }
        return state();
    }

    /** 当前轮次状态快照（不触发任何状态推进） */
    public ShakeStateDto state() {
        synchronized (lock) {
            val dto = new ShakeStateDto()
                    .setRoundId(roundId)
                    .setRunning(running)
                    .setEnabled(shakeEnabled())
                    // 手动模式下客户端要说「等司仪开始」，而不是「马上开始下一轮」
                    .setManual(manualMode())
                    .setStartAt(startAt)
                    .setEndAt(endAt)
                    .setServerTs(clock.getAsLong())
                    .setDurationSec(roundSeconds());
            // 结算期 entries 仍是上一轮的数据（真正清空发生在开新轮那一刻），
            // 所以「人数 / 总次数」两个口径可以统一按 entries 算，不必区分阶段。
            long totalCount = 0L;
            for (val e : entries.values()) totalCount += e.count;
            val ranking = running ? rankingOf(entries) : frozenRanking;
            dto.setRanking(ranking);
            dto.setTotal(entries.size());
            dto.setTotalCount(totalCount);
            dto.setActive(!ranking.isEmpty());
            return dto;
        }
    }

    // ==================================================================
    //  司仪手动开轮 / 收轮（管理台「大屏控制」调用）
    // ==================================================================

    /**
     * 司仪点「开始新一轮」。
     *
     * <p>手动模式下它是<b>唯一</b>的开局入口；自动模式下它等价于「立刻结束当前轮并开新一轮」
     * —— 现场想中途重开一轮（比如司仪刚喊完规则、上一轮白摇了）就用它，不必等倒计时走完。
     *
     * <p><b>为什么在「未开放」时拒绝而不是照开</b>：开了也计不了数
     * （{@link #report(String, Integer)} 第一行就挡回来了），宾客会看到倒计时在走、
     * 自己摇了却始终 0 次 —— 比「点不动」难解释得多。
     *
     * @return 操作结果与一句可直接展示给操作者的文案（含最新状态）
     */
    public HostAction startRoundByHost() {
        if (!shakeEnabled()) {
            return new HostAction(false, "摇一摇当前未开放，请先开放玩法再开始", state());
        }
        val now = clock.getAsLong();
        long id;
        int sec;
        synchronized (lock) {
            if (running) {
                return new HostAction(false,
                        "第 " + roundId + " 轮正在进行中，请先结束本轮", state());
            }
            startRound(now);
            id = roundId;
            sec = roundSeconds();
        }
        dirty = true;
        lastPublishAt = 0L; // 开局必须立刻推，否则宾客要等最多 500ms 才看到倒计时
        log.info("[摇一摇] 司仪手动开始第 {} 轮（{} 秒）", id, sec);
        return new HostAction(true, "第 " + id + " 轮已开始，共 " + sec + " 秒", state());
    }

    /**
     * 司仪点「结束本轮」：立刻结算，不等倒计时走完（司仪喊停、或已经有人摇赢了）。
     *
     * <p>结算后榜单冻结在屏上（自动模式 {@value #FREEZE_MS}ms 后自动开下一轮；
     * 手动模式一直留着，直到司仪点「开始新一轮」或关闭玩法）。
     *
     * @return 操作结果与一句可直接展示给操作者的文案（含最新状态）
     */
    public HostAction settleRoundByHost() {
        if (!shakeEnabled()) {
            return new HostAction(false, "摇一摇当前未开放，没有进行中的轮次", state());
        }
        val now = clock.getAsLong();
        long id;
        synchronized (lock) {
            if (roundId == 0L) {
                return new HostAction(false, "还没有开始过，点「开始新一轮」先开一轮", state());
            }
            if (!running) {
                return new HostAction(false, "本轮已经结束，榜单正在展示中", state());
            }
            settleLocked(now);
            id = roundId;
        }
        dirty = true;
        lastPublishAt = 0L;
        log.info("[摇一摇] 司仪手动结束第 {} 轮", id);
        val tail = manualMode() ? "，榜单已冻结，等您宣布名次"
                : "，" + (FREEZE_MS / 1000) + " 秒后自动开始下一轮";
        return new HostAction(true, "第 " + id + " 轮已结束" + tail, state());
    }

    // ==================================================================
    //  轮次推进 + 节流广播
    // ==================================================================

    /**
     * 节拍：推进轮次 + 按需广播。
     *
     * <p>{@code fixedDelay} 而非 {@code fixedRate}：本方法偶尔会因为广播慢一点，
     * 用它排下一次可以避免「堆积式补偿调用」。
     */
    @Scheduled(fixedDelay = PUBLISH_INTERVAL_MS)
    public void tick() {
        val now = clock.getAsLong();
        val on = shakeEnabled();
        if (on != lastEnabled) {
            // 开关翻转必须主动推一次，原因见 lastEnabled 的注释：
            // 「本来就空闲 + 顺手下拉开关」这种最常见的情形，下面两条逻辑都不会置 dirty。
            lastEnabled = on;
            dirty = true;
            lastPublishAt = 0L;
        }
        if (!on) {
            // 关闭时不仅不开新轮，还要把已经在跑的那一轮主动收掉：
            // 否则「摇到一半被关掉」会让大屏上的榜单永远停在那儿 —— 没人再上报，dirty 也就不会置起来。
            // 这里刻意**不提前 return**：收摊时要走完下面的广播，把空状态推给大屏去清屏。
            resetToIdle();
        } else {
            ensureRunning(now);
            // 有东西在屏上就要按 REFRESH_MS 重播一次，让「上一轮广播之后才连上来的屏」能对齐
            // （见 REFRESH_MS 的注释）。判据是 roundId != 0 而不是 running：
            // 手动模式下结算榜会一直挂着等司仪宣布名次，那恰恰是最不能丢的画面 ——
            // 现场「刷新一下大屏」很常见，只按 running 重播的话名次就再也回不来了。
            if (roundId != 0L && !dirty && now - lastPublishAt >= REFRESH_MS) {
                dirty = true;
            }
        }
        if (!dirty) return;
        if (now - lastPublishAt < PUBLISH_INTERVAL_MS) return;
        dirty = false;
        lastPublishAt = now;
        publish();
    }

    /**
     * 推进轮次状态机：未开局 → 开局；进行中且到时 → 结算；结算期满 → 开新轮。
     *
     * <p><b>手动模式下两条「自动开轮」分支都关掉</b>，只保留到点结算：
     * 开局交给 {@link #startRoundByHost()}，结算后榜单一直挂着等司仪宣布名次。
     * 到点结算<b>照旧自动</b> —— 司仪不可能一边主持一边盯着秒表按结束，
     * 而「摇满 N 秒」这个规则本身也该由服务端保证（客户端可被绕过）。
     *
     * <p>所有分支都在同一把锁里，避免 {@link #tick()}（定时线程）与
     * {@link #report(String, Integer)}（请求线程）同时推进。
     */
    private void ensureRunning(long now) {
        boolean transitioned = false;
        synchronized (lock) {
            if (roundId == 0L) {
                // 手动模式：未开局就一直不开，等司仪点「开始新一轮」
                if (!manualMode()) {
                    startRound(now);
                    transitioned = true;
                }
            } else if (running && now >= endAt) {
                settleLocked(now);
                transitioned = true;
            } else if (!running && now >= frozenUntil) {
                // 手动模式：结算期满也不自动接下一轮，榜单留在屏上等人来宣布
                if (!manualMode()) {
                    startRound(now);
                    transitioned = true;
                }
            }
        }
        if (transitioned) {
            dirty = true;
            lastPublishAt = 0L; // 状态切换必须立刻推，不等节流窗口
        }
    }

    /** 结算当前这一轮（锁内调用）：冻结最终榜单，进入展示期 */
    private void settleLocked(long now) {
        running = false;
        frozenUntil = now + FREEZE_MS;
        frozenRanking = rankingOf(entries);
        log.info("[摇一摇] 第 {} 轮结束（{}）：{} 人参与，共 {} 次",
                roundId, manualMode() ? "手动模式·等待司仪开下一轮" : "自动模式",
                entries.size(), sumOf(frozenRanking));
    }

    /**
     * 是否处于「手动开轮」模式。
     *
     * <p>未装配运行态（单测直接 new）时按<b>自动</b>处理：这样既有的自动轮次断言全部不受影响。
     */
    private boolean manualMode() {
        return siteRuntimeState != null && siteRuntimeState.isShakeManual();
    }

    /** 是否已有轮次（roundId != 0）；手动模式下「司仪还没点开始」时它为 false */
    private boolean hasRound() {
        synchronized (lock) {
            return roundId != 0L;
        }
    }

    /** 开新的一轮（清空上一轮计数） */
    private void startRound(long now) {
        roundId++;
        startAt = now;
        endAt = now + roundSeconds() * 1000L;
        running = true;
        frozenUntil = 0L;
        frozenRanking = new ArrayList<>();
        // 上一轮的计数不跨轮累积：否则「先到的人」永远压着后人，晚到的宾客完全没有参与感
        entries.clear();
    }

    /** 把当前状态广播给现场大屏（sendMessageToAll 会顺手镜像给预览窗） */
    private void publish() {
        if (sessionManagerUtils == null) return;
        val json = JsonUtils.toJson(state());
        sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(),
                "摇一摇状态", json, DefinedCode.SHAKE);
    }

    // ==================================================================
    //  内部工具
    // ==================================================================

    /**
     * 摇一摇当前是否开放 = <b>站点开关 ∧ 现场开关</b>。
     *
     * <p><b>两层各管一件事，缺一不可</b>：
     * <ul>
     *   <li><b>站点开关</b> {@code features.shakeGame}（yaml + 管理台覆盖）=
     *       「本场是否提供这个玩法」。关掉它，小程序互动中心的入口会一起消失 ——
     *       这场婚礼本来就没有这个环节。</li>
     *   <li><b>现场开关</b> {@code SiteRuntimeState.shakeEnabled}（大屏控制台一键、落库）=
     *       「此刻要不要开」。致辞、交换戒指、敬酒这些环节里，全场一起低头摇手机是纯粹的干扰，
     *       司仪需要按一下就静下来 —— 去管理台改配置要保存、要重进页面，现场来不及。</li>
     * </ul>
     * 用「与」而不是「或」：站点关掉是整场下线，控制台再怎么按也开不起来；
     * 而它也不会把站点开关顶掉。
     *
     * <p><b>刻意不跟现场弹幕开关联动</b>：弹幕 / 祝福会抢镜，仪式进行中通常要静默；
     * 而摇一摇恰恰是「司仪喊一声大家一起摇」这类助燃环节的玩法，仪式中反而最需要它。
     * 两者现场取舍相反，共用一个开关只会互相掣肘。
     *
     * <p>站点那层必须读<b>生效值</b>：管理台覆盖值只合并进
     * {@code SitePublicConfigService.effective()}，从不回写 {@code SiteConfigProp}，
     * 直接读配置对象会得到「小程序入口没了、服务端照收上报」的半失效状态。
     * 切换后最迟 1 秒（{@code effectiveFeatures()} 的缓存窗口）生效，
     * 下一个 {@code /shake/state} 就带上 {@code enabled=false}。
     */
    private boolean shakeEnabled() {
        boolean siteOn = sitePublicConfigService != null
                ? sitePublicConfigService.effectiveFeatures().isShakeGame()
                : siteConfigProp == null || siteConfigProp.getFeatures().isShakeGame();
        if (!siteOn) return false;
        // 未装配运行态（单测直接 new）时视为开放，行为只受站点开关约束
        return siteRuntimeState == null || siteRuntimeState.isShakeEnabled();
    }

    /**
     * 回到「未开局」的静止态（功能被关闭时收摊用）。幂等：已经是静止态就什么都不做。
     *
     * <p>把 {@code roundId} 归零、而不是仅仅置 {@code running=false}：这样重新打开时会走
     * {@code roundId == 0} 那条分支干净地开一轮，而不会掉进「结算展示期」里白等 6 秒。
     */
    private void resetToIdle() {
        boolean changed;
        synchronized (lock) {
            changed = roundId != 0L || !entries.isEmpty() || !frozenRanking.isEmpty();
            roundId = 0L;
            running = false;
            startAt = 0L;
            endAt = 0L;
            frozenUntil = 0L;
            entries.clear();
            frozenRanking = new ArrayList<>();
        }
        if (changed) {
            // 只置一次 dirty：之后 tick 会一直走在这里，但 changed 恒为 false，不会重复广播
            dirty = true;
            lastPublishAt = 0L;
        }
    }

    /**
     * 轮次时长（秒），从配置读并夹到合理区间。
     *
     * <p><b>必须读生效值（{@code effectiveWithin1s()}），不能读 {@code SiteConfigProp}：</b>
     * 覆盖值只深合并进 DTO、从不回写 {@code SiteConfigProp}（与 {@link #shakeEnabled()}
     * 同一条规则）。否则管理台把「单轮时长」从 30 改成 60 之后，服务端轮次仍是 30 秒，
     * 而小程序倒计时按生效值走 60 秒 —— 倒计时归零时本轮其实早已结算，
     * 宾客还在摇、上报却被 {@code !running} 丢掉，表现为「一直摇，数字不动」。
     */
    private int roundSeconds() {
        int configured = effectiveDurationSec();
        if (configured < MIN_ROUND_SECONDS || configured > MAX_ROUND_SECONDS) {
            configured = configured <= 0 ? DEFAULT_ROUND_SECONDS : configured;
        }
        return Math.min(Math.max(configured, MIN_ROUND_SECONDS), MAX_ROUND_SECONDS);
    }

    /**
     * 单轮时长（秒）的生效值。
     *
     * <p>逐层判空而不是一路点下去：{@code effectiveWithin1s()} 在「公开配置服务未装配 / mock 未打桩」
     * 的场景下会返回 {@code null}，一路 {@code .getMini().getShake()} 就是 NPE ——
     * 而轮次时长这种东西一旦 NPE，整个 {@code tick()} 都会挂，摇一摇直接停摆。
     * 拿不到生效值时回落到 yaml 原值，宁可用错的值继续跑，也不要停。
     */
    private int effectiveDurationSec() {
        if (sitePublicConfigService != null) {
            val eff = sitePublicConfigService.effectiveWithin1s();
            if (eff != null && eff.getMini() != null && eff.getMini().getShake() != null) {
                return eff.getMini().getShake().getDurationSec();
            }
        }
        return siteConfigProp == null ? 0 : siteConfigProp.getMini().getShake().getDurationSec();
    }

    /** 取（或建）一个计数项，顺便把昵称头像查出来缓存住（每轮每人只查一次） */
    private Entry ensureEntry(String openid) {
        val exists = entries.get(openid);
        if (exists != null) return exists;
        val user = wxService == null ? null : wxService.getUser(openid);
        if (user == null) return null;
        val entry = new Entry();
        entry.nickName = shortNick(user.getNickName());
        entry.avatarUrl = user.getAvatarUrl();
        val prev = entries.putIfAbsent(openid, entry);
        return prev != null ? prev : entry;
    }

    /** 按次数倒序取前 {@value #TOP_N} 名（0 次的不上榜） */
    private List<ShakeStateDto.Row> rankingOf(Map<String, Entry> source) {
        val sorted = new ArrayList<Entry>();
        for (val e : source.values()) if (e.count > 0) sorted.add(e);
        sorted.sort(Comparator.comparingLong((Entry e) -> e.count).reversed());
        val out = new ArrayList<ShakeStateDto.Row>(Math.min(sorted.size(), TOP_N));
        for (int i = 0; i < sorted.size() && i < TOP_N; i++) {
            val e = sorted.get(i);
            out.add(new ShakeStateDto.Row()
                    .setRank(i + 1)
                    .setNickName(e.nickName)
                    .setAvatarUrl(e.avatarUrl)
                    .setCount(e.count));
        }
        return out;
    }

    private static long sumOf(List<ShakeStateDto.Row> rows) {
        long sum = 0L;
        for (val r : rows) sum += r.getCount();
        return sum;
    }

    private static String shortNick(String nick) {
        val name = org.apache.commons.lang3.StringUtils.defaultIfBlank(nick, "神秘嘉宾").trim();
        return name.length() > 16 ? name.substring(0, 16) : name;
    }

    /**
     * 司仪手动操作的结果。
     *
     * <p>带 {@code msg} 而不只回 {@code boolean}：同一件「没成功」的事在现场有截然不同的
     * 处置（「已暂停」要去开开关、「本轮还在进行中」要先结束），让前端自己拼文案迟早会拼错。
     * 带 {@code state} 是为了让控制台一次调用就能刷新自己的显示，不必再拉一次 {@code /shake/state}。
     */
    public static final class HostAction {
        /** 是否真的执行了（false = 被拒绝，原因见 {@code msg}） */
        public final boolean ok;
        /** 可直接展示给操作者的中文说明 */
        public final String msg;
        /** 操作后的最新状态 */
        public final ShakeStateDto state;

        HostAction(boolean ok, String msg, ShakeStateDto state) {
            this.ok = ok;
            this.msg = msg;
            this.state = state;
        }

        public boolean isOk() {
            return ok;
        }

        public String getMsg() {
            return msg;
        }

        public ShakeStateDto getState() {
            return state;
        }
    }

    /** 一个宾客在本轮的计数（可变，锁内更新） */
    private static final class Entry {
        volatile long count;
        volatile String nickName;
        volatile String avatarUrl;
    }
}
