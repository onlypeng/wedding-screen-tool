package vip.maosi.weddingServer.service.game;

import lombok.val;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.service.wx.WXService;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;

/**
 * 三款互动小游戏（默契问答 / 接福气 / 心动投票）的公共骨架。
 *
 * <h3>为什么抽出这一层</h3>
 * 三款游戏的「外壳」完全一样：司仪开一轮 → 宾客在手机上报 / 答 / 投 → 服务端聚合成榜 →
 * 大屏实时显示 → 到点结算 → 榜单冻结等司仪宣布。差别只在「这一轮里记什么、怎么排序」。
 * 各写一份就会出现三处各自漂移的节流窗口与收摊逻辑 —— 而这类 bug 的表现都是
 * 「大屏上的榜单不动了」，现场极难定位。
 *
 * <h3>与摇一摇最关键的差别：恒为「司仪开轮」</h3>
 * 摇一摇默认自动循环（宾客随时进来都能玩），而这三款都是<b>环节型玩法</b>：
 * 得先由司仪在控制台设好题目 / 时长、点开始，全场才知道「现在该干什么」。
 * 所以这里<b>没有自动开轮分支</b> —— 未开局就一直不开，结算后也一直停在结算榜上，
 * 直到司仪点「开始新一轮」或「收摊」。
 *
 * <p>到点结算<b>仍然自动</b>：司仪不该一边主持一边盯秒表，
 * 而且「这一轮就 N 秒」这条规则必须由服务端保证（客户端可被绕过）。
 *
 * <h3>广播策略（与 ShakeService 同一套，别改成「有上报就推」）</h3>
 * 作答 / 点击 / 投票都是高频动作。上报只改内存计数，由 {@link #tick()} 按
 * {@value #PUBLISH_INTERVAL_MS}ms 节流、且「有变化才推」，走各自独立的 WS code，
 * <b>不进大屏快照</b>。另有 {@value #REFRESH_MS}ms 的心跳重播：广播没有回放，
 * 一块「上一拍之后才连上来」的屏（刷新 / 重启 / 临时开预览窗）若没人再动，
 * 就永远拿不到状态。判据是 {@code roundId != 0} 而不是 {@code running} ——
 * 结算榜恰恰是最不能丢的画面。
 *
 * @param <S> 本游戏的状态 DTO 类型
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Slf4j
public abstract class AbstractRoundGameService<S> {

    /** 节流窗口：最快多久推一次 */
    public static final long PUBLISH_INTERVAL_MS = 500L;

    /** 心跳式重播间隔：本轮进行中时至少这么久重推一次，让后连上来的屏能对齐 */
    public static final long REFRESH_MS = 2000L;

    /**
     * 结算展示期（毫秒）：榜单冻结着给全场看这么久。
     *
     * <p>比摇一摇的 6 秒略长：这三款都要司仪念名次 / 念答案，8 秒才够说完一句。
     */
    public static final long FREEZE_MS = 8000L;

    /** 榜单只推前 N 名：大屏一屏放得下 */
    public static final int TOP_N = 10;

    @Autowired(required = false)
    protected WXService wxService;
    @Autowired(required = false)
    protected SessionManagerUtils sessionManagerUtils;

    /** 轮次与计数全部在锁内推进，避免定时线程与请求线程同时推进出半新半旧的状态 */
    protected final Object lock = new Object();

    private long roundId = 0L;
    private long startAt = 0L;
    private long endAt = 0L;
    /** true = 本轮进行中；false = 处于结算展示期或尚未开局 */
    private boolean running = false;
    /** 结算展示期的结束时刻（running=false 时有效） */
    private long frozenUntil = 0L;

    /** openid → 本轮记录（昵称头像每轮每人只查一次库） */
    protected final Map<String, Entry> entries = new ConcurrentHashMap<>();

    private volatile boolean dirty = false;
    private volatile long lastPublishAt = 0L;

    /**
     * 上一次认为已经同步给大屏的「开放」状态。
     *
     * <p><b>为什么需要它</b>：关闭时必须让大屏知道，但收摊是幂等的（已经空闲就不置 dirty）——
     * 于是「现场本来就没人玩、司仪顺手把开关关掉」这种最常见的情形反而一条消息都不发，
     * 那块屏会一直以为自己还开着。这里显式识别翻转并强制推一次。
     */
    private volatile boolean lastEnabled = true;

    private LongSupplier clock = System::currentTimeMillis;

    /** 单测替换时钟 */
    public void setClock(LongSupplier clock) {
        this.clock = clock == null ? System::currentTimeMillis : clock;
    }

    protected long now() {
        return clock.getAsLong();
    }

    // ==================================================================
    //  子类必须实现
    // ==================================================================

    /** 本游戏广播用的 WS code（{@link DefinedCode#QUIZ} / {@code CATCH} / {@code VOTE}） */
    protected abstract DefinedCode code();

    /** 日志与提示文案里的游戏名（如「默契问答」） */
    protected abstract String gameName();

    /** 本游戏此刻是否开放 = 站点开关 ∧ 现场开关；必须读<b>生效值</b>（理由同 ShakeService） */
    protected abstract boolean enabled();

    /** 本轮时长（秒） */
    protected abstract int roundSeconds();

    /** 构造状态快照（<b>在锁内调用</b>，子类可直接读 {@link #roundId()} 等访问器） */
    protected abstract S snapshotLocked(long now);

    /** 开新轮时的钩子（锁内）：清空本游戏自己的额外数据 */
    protected void onRoundStartLocked() {
    }

    /** 结算时的钩子（锁内） */
    protected void onSettleLocked() {
    }

    /** 收摊时的钩子（锁内）：把本游戏自己的额外数据一起清回初始态 */
    protected void onResetLocked() {
    }

    // ==================================================================
    //  节拍（子类用 @Scheduled 覆写 tick 并调 super）
    // ==================================================================

    /**
     * 节拍：推进轮次 + 按需广播。
     *
     * <p>子类要写成：
     * <pre>{@code
     * @Scheduled(fixedDelay = AbstractRoundGameService.PUBLISH_INTERVAL_MS)
     * @Override public void tick() { super.tick(); }
     * }</pre>
     * 注解不会继承到基类的方法上，所以必须由子类各自声明（也就各自有一个独立的定时器）。
     */
    public void tick() {
        val now = clock.getAsLong();
        val on = enabled();
        if (on != lastEnabled) {
            lastEnabled = on;
            dirty = true;
            lastPublishAt = 0L;
        }
        if (!on) {
            // 关闭时不仅不开新轮，还要把已经在跑的那一轮主动收掉：
            // 否则「玩到一半被关掉」会让大屏上的榜单永远停在那儿 —— 没人再上报，dirty 也就不会置起来。
            // 这里刻意**不提前 return**：收摊后要走完下面的广播，把空状态推给大屏去清屏。
            resetToIdle();
        } else {
            ensureSettled(now);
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

    /** 当前状态快照（不触发任何状态推进） */
    public S state() {
        synchronized (lock) {
            return snapshotLocked(clock.getAsLong());
        }
    }

    // ==================================================================
    //  司仪：开一轮 / 收一轮 / 收摊
    // ==================================================================

    /**
     * 司仪点「开始新一轮」。
     *
     * <p><b>为什么在「未开放」时拒绝而不是照开</b>：开了也计不了数
     * （参与接口第一行就把请求挡回来了），宾客会看到倒计时在走、自己却始终没成绩 ——
     * 比「点不动」难解释得多。
     *
     * <p><b>为什么「本轮进行中」时拒绝</b>：中途重开会让已经答过的人凭空失去成绩，
     * 现场会有人喊「我明明答对了」。要先结束本轮。
     *
     * @param startHook 开轮前的准备工作（锁内执行，如写入题目）；不需要就传 null
     * @return 操作结果与一句可直接展示给操作者的文案（含最新状态）
     */
    protected HostAction<S> startByHost(Runnable startHook) {
        if (!enabled()) {
            return new HostAction<>(false, gameName() + "当前未开放，请先开放玩法再开始", state());
        }
        val now = clock.getAsLong();
        long id;
        int sec;
        synchronized (lock) {
            if (running) {
                return new HostAction<>(false, "第 " + roundId + " 轮正在进行中，请先结束本轮", state());
            }
            if (startHook != null) startHook.run();
            startRoundLocked(now);
            id = roundId;
            sec = roundSeconds();
        }
        dirty = true;
        lastPublishAt = 0L; // 开局必须立刻推，否则宾客要等最多 500ms 才看到倒计时
        log.info("[{}] 司仪开始第 {} 轮（{} 秒）", gameName(), id, sec);
        return new HostAction<>(true, "第 " + id + " 轮已开始，共 " + sec + " 秒", state());
    }

    /**
     * 司仪点「结束本轮」：立刻结算，不等倒计时走完。
     *
     * <p>结算后榜单冻结在屏上，一直留着等司仪点「开始新一轮」或「收摊」——
     * 这三款没有自动接下一轮，念完名次就该停在那儿。
     *
     * @return 操作结果与一句可直接展示给操作者的文案
     */
    protected HostAction<S> stopByHost() {
        if (!enabled()) {
            return new HostAction<>(false, gameName() + "当前未开放", state());
        }
        val now = clock.getAsLong();
        long id;
        synchronized (lock) {
            if (roundId == 0L) {
                return new HostAction<>(false, "还没有开始过，点「开始新一轮」先开一轮", state());
            }
            if (!running) {
                return new HostAction<>(false, "本轮已经结束，榜单正在展示中", state());
            }
            settleLocked(now);
            id = roundId;
        }
        dirty = true;
        lastPublishAt = 0L;
        log.info("[{}] 司仪结束第 {} 轮", gameName(), id);
        // 不说「榜单」：投票的结果是两根柱子，不是排行 —— 现场念出来的那句话要跟画面一致
        return new HostAction<>(true, "第 " + id + " 轮已结束，结果已冻在大屏上，等您宣布", state());
    }

    /**
     * 收摊：回到「未开局」的静止态（关掉玩法时调用，让大屏把榜单收起来）。
     *
     * @return 操作结果（幂等：本来就是静止态也返回 ok，只是不产生变化）
     */
    public HostAction<S> clearByHost() {
        boolean changed;
        synchronized (lock) {
            changed = roundId != 0L || !entries.isEmpty();
            resetToIdleLocked();
        }
        if (changed) {
            dirty = true;
            lastPublishAt = 0L;
        }
        log.info("[{}] 已收摊（{}）", gameName(), changed ? "清掉了屏上的内容" : "本来就是空的");
        return new HostAction<>(true, changed ? "已收起大屏上的" + gameName() : gameName() + "本来就没有内容", state());
    }

    // ==================================================================
    //  轮次推进
    // ==================================================================

    /**
     * 到点结算（唯一的自动推进）。
     *
     * <p>只做「进行中且到时 → 结算」这一件事：这三款游戏的开局与开下一轮都由司仪控制，
     * 自动接下一轮会让「司仪还没念完上一轮名次」就翻页。
     */
    private void ensureSettled(long now) {
        boolean transitioned = false;
        synchronized (lock) {
            if (running && now >= endAt) {
                settleLocked(now);
                transitioned = true;
            }
        }
        if (transitioned) {
            dirty = true;
            lastPublishAt = 0L; // 状态切换必须立刻推，不等节流窗口
        }
    }

    /** 开新的一轮（锁内）：清空上一轮的记录 */
    private void startRoundLocked(long now) {
        roundId++;
        startAt = now;
        endAt = now + roundSeconds() * 1000L;
        running = true;
        frozenUntil = 0L;
        // 上一轮的记录不跨轮累积：否则「先到的人」永远压着后人，晚到的宾客完全没有参与感
        entries.clear();
        onRoundStartLocked();
    }

    /** 结算当前这一轮（锁内）：进入展示期 */
    private void settleLocked(long now) {
        running = false;
        frozenUntil = now + FREEZE_MS;
        onSettleLocked();
        log.info("[{}] 第 {} 轮结束：{} 人参与", gameName(), roundId, entries.size());
    }

    /**
     * 回到静止态（功能被关闭 / 司仪收摊时）。幂等：已经是静止态就什么都不做。
     *
     * <p>把 {@code roundId} 归零、而不是仅仅置 {@code running=false}：
     * 这样重新打开时会走「未开局」那条分支干净地开一轮，而不会掉进结算展示期里白等几秒。
     */
    private void resetToIdle() {
        boolean changed;
        synchronized (lock) {
            changed = roundId != 0L || !entries.isEmpty();
            resetToIdleLocked();
        }
        if (changed) {
            dirty = true;
            lastPublishAt = 0L;
        }
    }

    private void resetToIdleLocked() {
        roundId = 0L;
        running = false;
        startAt = 0L;
        endAt = 0L;
        frozenUntil = 0L;
        entries.clear();
        onResetLocked();
    }

    /** 把当前状态广播给现场大屏（sendMessageToAll 会顺手镜像给预览窗） */
    private void publish() {
        if (sessionManagerUtils == null) return;
        val json = JsonUtils.toJson(state());
        sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(),
                gameName() + "状态", json, code());
    }

    // ==================================================================
    //  给子类用的访问器（**必须在锁内调用**）
    // ==================================================================

    protected long roundId() {
        return roundId;
    }

    protected boolean running() {
        return running;
    }

    protected long startAt() {
        return startAt;
    }

    protected long endAt() {
        return endAt;
    }

    /** 是否已有轮次（roundId != 0）；司仪还没点开始时它为 false */
    protected boolean hasRound() {
        return roundId != 0L;
    }

    /** 有人在参与（用于判断是否要显示榜单） */
    protected boolean hasEntries() {
        return !entries.isEmpty();
    }

    /** 标记「有变化、待推送」 */
    protected void markDirty() {
        dirty = true;
    }

    /** 取（或建）一个参与记录，顺便把昵称头像查出来缓存住（每轮每人只查一次库） */
    protected Entry ensureEntry(String openid) {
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

    protected static String shortNick(String nick) {
        val name = org.apache.commons.lang3.StringUtils.defaultIfBlank(nick, "神秘嘉宾").trim();
        return name.length() > 16 ? name.substring(0, 16) : name;
    }

    /**
     * 司仪手动操作的结果。
     *
     * <p>带 {@code msg} 而不只回 {@code boolean}：同一件「没成功」的事在现场有截然不同的
     * 处置（「未开放」要去开开关、「本轮还在进行中」要先结束），让前端自己拼文案迟早会拼错。
     * 带 {@code state} 是为了让控制台一次调用就能刷新自己的显示，不必再拉一次状态接口。
     */
    public static final class HostAction<S> {
        private final boolean ok;
        private final String msg;
        private final S state;

        HostAction(boolean ok, String msg, S state) {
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

        public S getState() {
            return state;
        }
    }

    /** 一个宾客在本轮的记录（可变，锁内更新） */
    protected static final class Entry {
        /** 计数：接福气=接到的个数，问答=1 表示答对，投票=未使用 */
        public volatile long count;
        /** 选择的选项下标（问答 = 所选答案，投票 = 所选阵营） */
        public volatile int option = -1;
        /** 本轮最后一次动作的时刻（问答据此排「谁先答对」） */
        public volatile long ts;
        public volatile String nickName;
        public volatile String avatarUrl;
    }
}
