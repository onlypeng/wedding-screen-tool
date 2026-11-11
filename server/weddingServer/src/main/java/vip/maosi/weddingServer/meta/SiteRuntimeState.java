package vip.maosi.weddingServer.meta;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import vip.maosi.weddingServer.domain.SiteSetting;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.util.JsonUtils;

import java.util.Date;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 站点的「运行时」状态（移植自主仓库，按 worktree 无历史数据直接 v2 落地）。
 *
 * <p>内部按<b>是否持久化</b>拆成两族：
 * <ul>
 *     <li>{@link Intent 意图}：现场操作完就该被记住（弹幕开关、摇一摇开关、公告、中奖名单），
 *         每次变更写库（{@code site_setting} 表 key=runtime，v2 格式）；</li>
 *     <li>{@link Live 实时}：大屏播放进度等瞬态数据，只存内存、绝不写库。</li>
 * </ul>
 *
 * <p>和 {@link SiteConfigProp} 的区别在语义：{@code site.*} 是<b>配置</b>（启动初始值），
 * 这里是<b>状态</b>（现场随时点一下就变）。最典型的场景是「弹幕开关」：
 * {@code /manage/setting} 与 {@code /bullet/sendBullet} 均优先读它，
 * 小程序端无需发版即可感知。
 *
 * <p>对外 getter/setter 保持扁平，拆分是内部的「写不写库」边界。
 *
 * @author Alex（工程师，移植）
 */
@Slf4j
@Component
public class SiteRuntimeState {

    /** site_setting 表里运行时状态的 key */
    public static final String RUNTIME_KEY = "runtime";

    /** 落库那半边：现场操作的意图（static 嵌套类，圈出「这几个字段一起写库」） */
    private static final class Intent {
        /** 观众是否还能发弹幕。初始值来自 site.features.send-bullet */
        final AtomicBoolean bulletEnabled = new AtomicBoolean(true);
        /**
         * 现场是否开放「全场摇一摇」。初始值来自 site.features.shake-game。
         *
         * <p><b>它只是第二层</b>：站点开关（{@code site.features.shake-game}，管理台可覆盖）
         * 决定「本场是否提供这个玩法」，关掉之后小程序入口一并消失；这里决定「此刻要不要开」，
         * 供司仪在致辞、交换戒指这些环节一键暂停 —— 改配置要保存、要重进页面，现场来不及。
         * 两者是<b>「与」</b>的关系：站点关掉时，这里再怎么按也开不起来。
         */
        final AtomicBoolean shakeEnabled = new AtomicBoolean(true);
        /**
         * 摇一摇是否由司仪<b>手动开轮</b>（true = 手动，false = 自动循环，<b>默认</b>）。
         *
         * <p>自动模式是「任何时刻进来的宾客都能立刻参与」的那一档（一轮结束自动开下一轮），
         * 适合迎宾 / 候场这种「一直有人来、没人盯着后台」的时段。手动模式则把开局权交给司仪：
         * 点「开始新一轮」才起倒计时，到点结算后<b>停住</b>等司仪宣布名次，不再自动开下一轮 ——
         * 游戏环节要有明确的「开始 / 结束」仪式感时用它。
         *
         * <p><b>它只管「谁来开局」，不管「能不能摇」</b>：能不能摇仍由
         * {@code ShakeService.shakeEnabled()}（站点 ∧ 现场）决定，两者正交。
         * 手动模式下把 {@link #shakeEnabled} 关掉，照样是「收摊、不计数」。
         *
         * <p><b>默认 false 是刻意的</b>：改成默认 true 会让所有已部署的现场「突然不再自动开轮」
         * —— 司仪不知道要按按钮，宾客只会看到榜单一直不动。
         */
        final AtomicBoolean shakeManual = new AtomicBoolean(false);
        /**
         * 三款互动小游戏的现场开关（与 {@link #shakeEnabled} 同一层：此刻开不开）。
         *
         * <p>它们<b>没有「手动 / 自动」那一维</b>：默契问答 / 接福气 / 心动投票
         * 本来就恒为「司仪开轮」（题目、时长都要现场定），不存在自动循环模式。
         */
        final AtomicBoolean quizEnabled = new AtomicBoolean(true);
        final AtomicBoolean catchEnabled = new AtomicBoolean(true);
        final AtomicBoolean voteEnabled = new AtomicBoolean(true);
        /** 大屏上正在展示的主持人公告；空串表示没有 */
        final AtomicReference<String> announce = new AtomicReference<>("");
        /** 大屏上正在展示的中奖名单（JSON 字符串 [{userName,prizeName,avatarUrl}]）；空串表示不展示 */
        final AtomicReference<String> winners = new AtomicReference<>("");
        /** 当前激活环节 id（含 "ceremony"）；空串 = 空闲态。一期先预留，二期环节台写入。 */
        final AtomicReference<String> cueActive = new AtomicReference<>("");
        /** 切入环节前的空闲态快照 JSON；空串 = 没有快照。一期先预留，二期环节台写入。 */
        final AtomicReference<String> cueRestore = new AtomicReference<>("");
        /**
         * **仪式基线**：进入仪式之后（仪式「开始」项已生效）现场的样子，空串 = 没有基线。
         *
         * <p>普通环节的起点：每条环节都先回到它，再落自己的「开始」项 —— 于是环节与环节之间
         * 不会互相串味（上一条环节推的照片墙 / 曲子不会漏进下一条），现场也不用为每条环节
         * 反复配「结束时」把东西收回去。
         */
        final AtomicReference<String> cueBaseline = new AtomicReference<>("");
    }

    /** 纯内存那半边：大屏实时上报（volatile 整串替换，无 CAS 需求） */
    private static final class Live {
        volatile String screenProgress = "";
        volatile String screenMusicState = "";
        volatile String screenVideoState = "";
        volatile String cacheState = "";
    }

    private final Intent intent = new Intent();
    private final Live live = new Live();

    private SiteSettingService siteSettingService;

    @Autowired
    public void setSiteSettingService(SiteSettingService siteSettingService) {
        this.siteSettingService = siteSettingService;
    }

    /** 初始值来自配置（site.features.send-bullet / shake-game） */
    @Autowired
    public void initFromConfig(SiteConfigProp siteConfigProp) {
        intent.bulletEnabled.set(siteConfigProp.getFeatures().isSendBullet());
        intent.shakeEnabled.set(siteConfigProp.getFeatures().isShakeGame());
        intent.quizEnabled.set(siteConfigProp.getFeatures().isQuizGame());
        intent.catchEnabled.set(siteConfigProp.getFeatures().isCatchGame());
        intent.voteEnabled.set(siteConfigProp.getFeatures().isVoteGame());
    }

    // ==================================================================
    // 启动恢复
    // ==================================================================

    /**
     * 启动完成后从数据库恢复<b>意图</b>。
     *
     * <p>挂 {@code ApplicationReadyEvent} 而非 {@code @PostConstruct}：后者跑在
     * spring.sql.init 建表脚本之前，本地 H2 首次启动时 site_setting 还不存在。
     * 库里没有记录就保持 yaml 初始值。实时字段不恢复（那是别人机器的状态）。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void loadFromDb() {
        try {
            if (siteSettingService == null) return;
            SiteSetting row = siteSettingService.getById(RUNTIME_KEY);
            if (row == null) return;
            val node = JsonUtils.readTree(row.getSettingValue());
            if (node == null || !node.isObject()) return;
            // 同时认两种形状：v2 新格式（intent 子对象）与 v1 老格式（扁平）
            val src = node.has("intent") && node.get("intent").isObject()
                    ? node.get("intent")
                    : node;
            applyIntent(src);
            log.info("[运行态] 已从数据库恢复：弹幕={}，摇一摇={}（{}开轮），公告={}字，中奖名单={}",
                    intent.bulletEnabled.get() ? "开放" : "静默",
                    intent.shakeEnabled.get() ? "开放" : "暂停",
                    intent.shakeManual.get() ? "手动" : "自动",
                    intent.announce.get().length(),
                    intent.winners.get().isEmpty() ? "无" : "展示中");
        } catch (Exception e) {
            log.warn("[运行态] 恢复失败（{}），按配置文件初始值运行", e.getMessage());
        }
    }

    /** 从配置节点读意图字段；缺字段一律保留当前值（不冲掉 yaml 初始值） */
    private void applyIntent(JsonNode src) {
        intent.bulletEnabled.set(src.path("bulletEnabled").asBoolean(intent.bulletEnabled.get()));
        intent.announce.set(src.path("announce").asText(""));
        intent.winners.set(src.path("winners").asText(""));
        // 一期旧库只有前三个字段；缺 cueActive/cueRestore 时保留当前值（向后兼容）
        intent.cueActive.set(src.path("cueActive").asText(""));
        intent.cueRestore.set(src.path("cueRestore").asText(""));
        // 更早的库没有 cueBaseline：缺字段时清空（它只是「本次仪式」的临时基线，
        // 重启后本就不该拿旧基线当起点）
        intent.cueBaseline.set(src.path("cueBaseline").asText(""));
        // 摇一摇开关是后加的：旧库没有这个键，缺字段保留 initFromConfig 播种的配置值。
        // 若这里默认成 false，老库升级后摇一摇会「自己关掉」——那是最难查的一类回归。
        intent.shakeEnabled.set(src.path("shakeEnabled").asBoolean(intent.shakeEnabled.get()));
        // 手动模式同样是后加的：旧库没有这个键时保持默认的「自动循环」，别把现场悄悄切成手动
        intent.shakeManual.set(src.path("shakeManual").asBoolean(intent.shakeManual.get()));
        // 三款小游戏同样是后加的：缺键时保留配置播种值，别让老库升级后玩法「自己关掉」
        intent.quizEnabled.set(src.path("quizEnabled").asBoolean(intent.quizEnabled.get()));
        intent.catchEnabled.set(src.path("catchEnabled").asBoolean(intent.catchEnabled.get()));
        intent.voteEnabled.set(src.path("voteEnabled").asBoolean(intent.voteEnabled.get()));
    }

    // ==================================================================
    // 意图（落库）
    // ==================================================================

    public boolean isBulletEnabled() {
        return intent.bulletEnabled.get();
    }

    /** @return 变更后的状态 */
    public boolean setBulletEnabled(boolean enabled) {
        intent.bulletEnabled.set(enabled);
        persist();
        return enabled;
    }

    /** 恢复到配置文件里的初始值 */
    public boolean resetBullet(SiteConfigProp siteConfigProp) {
        val initial = siteConfigProp.getFeatures().isSendBullet();
        intent.bulletEnabled.set(initial);
        persist();
        return initial;
    }

    /**
     * 现场是否开放「全场摇一摇」。
     *
     * <p>这只是<b>运行态那一层</b>；能不能摇要问 {@code ShakeService.shakeEnabled()}，
     * 它算的是「站点开关 ∧ 这里」。
     */
    public boolean isShakeEnabled() {
        return intent.shakeEnabled.get();
    }

    /** @return 变更后的状态 */
    public boolean setShakeEnabled(boolean enabled) {
        intent.shakeEnabled.set(enabled);
        persist();
        return enabled;
    }

    /**
     * 摇一摇是否处于<b>手动开轮</b>模式（true = 司仪点「开始新一轮」才开；false = 自动循环）。
     *
     * <p>它<b>不参与</b>「能不能摇」的判定 —— 那件事在 {@code ShakeService.shakeEnabled()}
     * （站点 ∧ 现场）。这里只回答「轮次由谁开始」。
     */
    public boolean isShakeManual() {
        return intent.shakeManual.get();
    }

    /**
     * 切换手动 / 自动开轮模式。
     *
     * <p><b>切换本身不开局也不收摊</b>：自动→手动时，正在跑的那一轮照常跑到点再结算
     * （突然掐掉会让摇到一半的宾客很莫名），结算后停住等司仪；手动→自动时，
     * 若当前是空闲态，{@code ShakeService.tick()} 会在下一个节拍自动开一轮。
     *
     * @return 变更后的模式
     */
    public boolean setShakeManual(boolean manual) {
        intent.shakeManual.set(manual);
        persist();
        return manual;
    }

    // ------------------------------------------------------------------
    //  三款互动小游戏的现场开关（与摇一摇同一层：此刻开不开）
    // ------------------------------------------------------------------

    public boolean isQuizEnabled() {
        return intent.quizEnabled.get();
    }

    /** @return 变更后的状态 */
    public boolean setQuizEnabled(boolean enabled) {
        intent.quizEnabled.set(enabled);
        persist();
        return enabled;
    }

    public boolean isCatchEnabled() {
        return intent.catchEnabled.get();
    }

    /** @return 变更后的状态 */
    public boolean setCatchEnabled(boolean enabled) {
        intent.catchEnabled.set(enabled);
        persist();
        return enabled;
    }

    public boolean isVoteEnabled() {
        return intent.voteEnabled.get();
    }

    /** @return 变更后的状态 */
    public boolean setVoteEnabled(boolean enabled) {
        intent.voteEnabled.set(enabled);
        persist();
        return enabled;
    }

    public String getAnnounce() {
        return intent.announce.get();
    }

    /** @param text 传空串表示关闭公告 */
    public void setAnnounce(String text) {
        intent.announce.set(text == null ? "" : text);
        persist();
    }

    public String getWinners() {
        return intent.winners.get();
    }

    /** @param json 传空串表示关闭中奖名单 */
    public void setWinners(String json) {
        intent.winners.set(json == null ? "" : json);
        persist();
    }

    /** 大屏是否正在展示中奖名单 */
    public boolean isWinnersShowing() {
        return !intent.winners.get().isEmpty();
    }

    // ------------------------------------------------------------------
    //  环节激活态（一期预留字段，二期环节台写入；此处仅提供读写与持久化通道）
    // ------------------------------------------------------------------

    /** 当前激活环节 id（含 "ceremony"）；空串表示空闲态 */
    public String getCueActive() {
        return intent.cueActive.get();
    }

    /** @param cueId 传空串表示无进行中环节 */
    public void setCueActive(String cueId) {
        intent.cueActive.set(cueId == null ? "" : cueId);
        persist();
    }

    /** 切入环节前的空闲态快照 JSON；空串表示没有快照 */
    public String getCueRestore() {
        return intent.cueRestore.get();
    }

    /** @param json 传空串表示清除快照 */
    public void setCueRestore(String json) {
        intent.cueRestore.set(json == null ? "" : json);
        persist();
    }

    /** 仪式基线（进入仪式之后现场的样子）；空串表示当前没有仪式基线 */
    public String getCueBaseline() {
        return intent.cueBaseline.get();
    }

    /** @param json 传空串表示清除基线（退出仪式时清） */
    public void setCueBaseline(String json) {
        intent.cueBaseline.set(json == null ? "" : json);
        persist();
    }

    /**
     * 把当前<b>意图</b>快照写进 site_setting（v2 格式 {@code {"version":2,"intent":{...}}}）；
     * 失败只记日志，不影响内存状态。实时字段永远不进这里。
     */
    void persist() {
        if (siteSettingService == null) {
            // 单测（standalone MockMvc）等未装配持久层的场景：内存状态照常生效
            return;
        }
        try {
            ObjectNode intentNode = JsonUtils.newObject();
            intentNode.put("bulletEnabled", intent.bulletEnabled.get());
            intentNode.put("announce", intent.announce.get());
            intentNode.put("winners", intent.winners.get());
            // v2 格式共 11 个意图字段（+ shakeEnabled/shakeManual/quiz|catch|voteEnabled/
            // cueActive/cueRestore/cueBaseline）。旧库只有前三个，applyIntent 缺字段
            // 保留当前值 → 向后兼容照常加载。
            intentNode.put("shakeEnabled", intent.shakeEnabled.get());
            intentNode.put("shakeManual", intent.shakeManual.get());
            intentNode.put("quizEnabled", intent.quizEnabled.get());
            intentNode.put("catchEnabled", intent.catchEnabled.get());
            intentNode.put("voteEnabled", intent.voteEnabled.get());
            intentNode.put("cueActive", intent.cueActive.get());
            intentNode.put("cueRestore", intent.cueRestore.get());
            intentNode.put("cueBaseline", intent.cueBaseline.get());

            ObjectNode root = JsonUtils.newObject();
            root.put("version", 2);
            root.set("intent", intentNode);

            siteSettingService.saveOrUpdate(
                    new SiteSetting(RUNTIME_KEY, JsonUtils.toJson(root), new Date()));
        } catch (Exception e) {
            log.warn("[运行态] 状态写库失败（{}），内存状态不受影响，重启后可能回退", e.getMessage());
        }
    }

    // ==================================================================
    // 实时（纯内存，绝不写库）
    // ==================================================================

    /** 大屏照片墙的最新进度（JSON）；空串表示暂无上报。瞬态，不持久化。 */
    public String getScreenProgress() {
        return live.screenProgress;
    }

    public void setScreenProgress(String json) {
        live.screenProgress = json == null ? "" : json;
    }

    /** 大屏背景音乐播放状态（JSON）；瞬态，不持久化。 */
    public String getScreenMusicState() {
        return live.screenMusicState;
    }

    public void setScreenMusicState(String json) {
        live.screenMusicState = json == null ? "" : json;
    }

    /** 大屏视频播放状态（JSON）；瞬态，不持久化。 */
    public String getScreenVideoState() {
        return live.screenVideoState;
    }

    public void setScreenVideoState(String json) {
        live.screenVideoState = json == null ? "" : json;
    }

    /** 大屏资源缓存进度（JSON）；瞬态，不持久化。 */
    public String getCacheState() {
        return live.cacheState;
    }

    public void setCacheState(String json) {
        live.cacheState = json == null ? "" : json;
    }
}
