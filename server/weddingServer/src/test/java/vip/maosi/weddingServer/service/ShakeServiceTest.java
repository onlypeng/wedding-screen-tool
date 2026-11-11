package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.dto.ShakeStateDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.service.wx.WXService;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@link ShakeService} 的轮次状态机与上报限流单测。
 *
 * <p>覆盖五条「靠人工点点不出来、但线上一定出事」的规则：
 * <ol>
 *   <li><b>单次增量与单轮总量都有上限</b>——客户端可被绕过，限制不能只写在小程序里；</li>
 *   <li><b>换轮要清零</b>——不然「先到的人」永远压着后人（会跨轮累积），晚到的宾客毫无参与感；</li>
 *   <li><b>开关关掉要主动收摊</b>——只拒收新上报不够：正在跑的那一轮没人再上报，
 *       {@code dirty} 就不会再置起来，大屏上的旧榜单会<b>永远挂着</b>；</li>
 *   <li><b>心跳重播</b>——广播没有回放，一块在上一轮广播之后才连上来的屏必须能自己对齐；</li>
 *   <li><b>榜单只推前 N 名且 0 次不上榜</b>。</li>
 * </ol>
 *
 * <p>测试手法：不 sleep。时钟由 {@link ShakeService#setClock} 注入，推进轮次靠显式改时刻 +
 * 调 {@code tick()}，断言完全确定。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
class ShakeServiceTest {

    private ShakeService service;
    private SiteConfigProp config;
    private SitePublicConfigService configService;
    private SessionManagerUtils session;
    private final AtomicLong now = new AtomicLong(1_700_000_000_000L);

    /** 非 0 时代表「生效值 ≠ yaml 原值」：管理台改了配置，但 SiteConfigProp 没被回写 */
    private final AtomicInteger effDurationSecOverride = new AtomicInteger(0);

    @BeforeEach
    void setUp() {
        service = new ShakeService();
        config = new SiteConfigProp();
        session = Mockito.mock(SessionManagerUtils.class);
        // 生效开关的来源：实现里走的是它（配置对象上的值永远是 yaml 原值）。
        // 这里让它实时反映 config，于是「改 config.getFeatures()」仍然是有效的测试手法。
        configService = Mockito.mock(SitePublicConfigService.class);
        when(configService.effectiveFeatures()).thenAnswer(inv -> features());
        // 单轮时长同样只能读生效值（effectiveWithin1s），不能读 SiteConfigProp。
        // 这里让生效值实时反映 config，于是「改 config」仍然是有效的测试手法。
        when(configService.effectiveWithin1s()).thenAnswer(inv -> effective());

        WXService wx = Mockito.mock(WXService.class);
        // 12 个用于「榜单排序 / 截断」的宾客 + 1 个只报到不摇的
        for (int i = 1; i <= 12; i++) {
            when(wx.getUser("u" + i)).thenReturn(user("第" + i + "名"));
        }
        when(wx.getUser("zero")).thenReturn(user("只围观"));

        ReflectionTestUtils.setField(service, "wxService", wx);
        ReflectionTestUtils.setField(service, "sessionManagerUtils", session);
        ReflectionTestUtils.setField(service, "siteConfigProp", config);
        ReflectionTestUtils.setField(service, "sitePublicConfigService", configService);
        service.setClock(now::get);
    }

    @Test
    @DisplayName("增量与总量双重上限：改包狂摇最多到单轮上限，刷不爆榜单")
    void clampsDeltaAndRoundTotal() {
        ShakeStateDto first = service.report("u1", 999);
        assertThat(first.getTotalCount()).isEqualTo((long) ShakeService.MAX_DELTA);

        for (int i = 0; i < 200; i++) {
            service.report("u1", ShakeService.MAX_DELTA);
        }
        assertThat(service.state().getTotalCount()).isEqualTo(ShakeService.MAX_PER_ROUND);
    }

    @Test
    @DisplayName("轮次自动推进：到时结算冻结榜单，冻结期满开新轮并清空上一轮计数")
    void advancesRounds() {
        assertThat(service.report("u1", 5).getRoundId()).isEqualTo(1L);
        assertThat(service.state().getTotalCount()).isEqualTo(5L);

        // 到时：结算期（running=false，榜单冻结着给全场看）
        long end = service.state().getEndAt();
        now.set(end + 1);
        service.tick();
        ShakeStateDto frozen = service.state();
        assertThat(frozen.isRunning()).isFalse();
        assertThat(frozen.isActive()).isTrue();
        assertThat(frozen.getRanking()).hasSize(1);
        assertThat(frozen.getRanking().get(0).getNickName()).isEqualTo("第1名");

        // 冻结期满：开新轮，上一轮的计数不跨轮累积
        now.set(end + ShakeService.FREEZE_MS + 1);
        service.tick();
        ShakeStateDto next = service.state();
        assertThat(next.getRoundId()).isEqualTo(2L);
        assertThat(next.isRunning()).isTrue();
        assertThat(next.getTotal()).isZero();
        assertThat(next.getTotalCount()).isZero();
        assertThat(next.isActive()).isFalse();
    }

    @Test
    @DisplayName("榜单按次数倒序、只留前 N 名，0 次的人不上榜")
    void ranksAndTruncates() {
        service.join("zero"); // 报到但一次没摇
        for (int i = 1; i <= 12; i++) {
            service.report("u" + i, i);
        }

        ShakeStateDto state = service.state();
        assertThat(state.getRanking()).hasSize(ShakeService.TOP_N);
        assertThat(state.getRanking().get(0).getRank()).isEqualTo(1);
        assertThat(state.getRanking().get(0).getNickName()).isEqualTo("第12名");
        assertThat(state.getRanking().get(0).getCount()).isEqualTo(12L);
        assertThat(state.getRanking()).noneMatch(row -> row.getCount() <= 0 || "只围观".equals(row.getNickName()));
        // 人数口径包含只报到没摇的，次数口径只算真实摇动
        assertThat(state.getTotal()).isEqualTo(13);
        assertThat(state.getTotalCount()).isEqualTo(78L);
    }

    @Test
    @DisplayName("开关关闭：不再计数、enabled=false，并把已在跑的一轮主动收掉")
    void disabledStopsAndClears() {
        assertThat(service.report("u1", 5).getTotalCount()).isEqualTo(5L);

        config.getFeatures().setShakeGame(false);

        ShakeStateDto off = service.report("u1", 5);
        assertThat(off.isEnabled()).isFalse();
        assertThat(off.getTotalCount()).isEqualTo(5L); // 没有累加

        service.tick();
        ShakeStateDto idle = service.state();
        assertThat(idle.isEnabled()).isFalse();
        assertThat(idle.getRoundId()).isZero();
        assertThat(idle.getTotal()).isZero();
        assertThat(idle.isActive()).isFalse();
        // 收摊必须推一次空状态，否则大屏那张旧榜单会一直留在画面上
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));
    }

    @Test
    @DisplayName("心跳重播：本轮进行中无变化时每 2 秒也推一次；节流窗口内不重复推")
    void heartbeatsWhileRunning() {
        service.report("u1", 5);

        service.tick(); // 有变化 → 推
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        now.addAndGet(ShakeService.PUBLISH_INTERVAL_MS); // 500ms 后：无变化，不推
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        now.addAndGet(ShakeService.REFRESH_MS); // 再 2s：心跳推一次
        service.tick();
        verify(session, times(2)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));
    }

    @Test
    @DisplayName("关闭态只推「翻转那一次」，之后不再空转占带宽")
    void silentWhileDisabled() {
        config.getFeatures().setShakeGame(false);

        service.report("u1", 5);
        service.join("u1");
        // 开→关的翻转**必须**推一次：已经连上的那块屏（浏览器没刷新、WS 重连过）
        // 手里还留着上一份 enabled=true 的状态，不告诉它就不知道要清屏
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        // 之后再久都不推：关闭态没有「进行中」可言，心跳重播不适用
        now.addAndGet(ShakeService.REFRESH_MS * 3);
        service.tick();
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));
    }

    @Test
    @DisplayName("开关取「生效值」而非 yaml 原值：管理台关掉摇一摇，服务端必须跟着拒收并收摊")
    void gateReadsEffectiveConfig() {
        // 1) yaml 原值还是开的，先正常摇起来（上报只置脏，真正广播在 500ms 的 tick 里）
        assertThat(config.getFeatures().isShakeGame()).isTrue();
        assertThat(service.report("u1", 5).getRoundId()).isEqualTo(1L);
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        // 2) 管理台存了覆盖值：配置对象上读不到，只有生效值能读到 ——
        //    只读 siteConfigProp 的实现会在这里继续放行、继续计数，那正是要防的半失效
        when(configService.effectiveFeatures())
                .thenReturn(new PublicConfigDto.Features().setShakeGame(false));

        assertThat(service.report("u1", 5).isEnabled()).isFalse();
        assertThat(service.join("u1").isEnabled()).isFalse();

        service.tick();
        assertThat(service.state().getRoundId()).isZero();
        // 收摊还得推一次空状态，否则大屏那张旧榜单会一直留在画面上
        verify(session, times(2)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));
    }

    @Test
    @DisplayName("现场开关（运行态）：暂停即拒收并收摊，恢复后从干净的一轮重新开始")
    void runtimeTogglePausesAndResumes() {
        SiteRuntimeState runtime = new SiteRuntimeState(); // 未装配持久层：persist() 直接返回
        ReflectionTestUtils.setField(service, "siteRuntimeState", runtime);

        // 站点开 + 现场开（默认）⇒ 正常跑
        assertThat(service.report("u1", 5).getRoundId()).isEqualTo(1L);
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        // 只按现场那一层：站点开关一个字没动，服务端就该拒收
        runtime.setShakeEnabled(false);
        assertThat(service.report("u1", 5).isEnabled()).isFalse();
        service.tick();
        assertThat(service.state().isEnabled()).isFalse();
        assertThat(service.state().getRoundId()).isZero();
        verify(session, times(2)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        // 恢复后必须干净地开一轮：roundId 归零过的实现会走「未开局」分支，
        // 而不是掉进结算展示期白等 FREEZE_MS（现场会表现为「开了却要等 6 秒」）
        runtime.setShakeEnabled(true);
        ShakeStateDto back = service.report("u1", 5);
        assertThat(back.isEnabled()).isTrue();
        assertThat(back.isRunning()).isTrue();
        assertThat(back.getRoundId()).isEqualTo(1L);
        assertThat(back.getTotalCount()).isEqualTo(5L);
    }

    @Test
    @DisplayName("两层是「与」：站点开关关掉时，现场开关开着也摇不起来，且只推一次空状态")
    void siteGateWinsOverRuntime() {
        SiteRuntimeState runtime = new SiteRuntimeState();
        ReflectionTestUtils.setField(service, "siteRuntimeState", runtime);

        config.getFeatures().setShakeGame(false);
        // 现场那一层还是开的 —— 若实现用「或」，这里就会照常放行
        assertThat(runtime.isShakeEnabled()).isTrue();

        assertThat(service.report("u1", 5).isEnabled()).isFalse();
        assertThat(service.join("u1").isEnabled()).isFalse();
        assertThat(service.state().getRoundId()).isZero();
    }

    @Test
    @DisplayName("静止态被暂停也要推一次，且不重复推："
            + "resetToIdle() 在「本来就空闲」时判定无变化，只有开关翻转检测能发出这条消息")
    void disablingWhileIdleStillPushes() {
        SiteRuntimeState runtime = new SiteRuntimeState();
        ReflectionTestUtils.setField(service, "siteRuntimeState", runtime);

        // 谁也没摇过（roundId=0、entries 空）的时候把开关关掉。
        // 这正是现场最常见的操作：一桌人刚到、还没人开始摇，司仪先把它停掉。
        runtime.setShakeEnabled(false);
        service.tick();

        assertThat(service.state().isEnabled()).isFalse();
        assertThat(service.state().getRoundId()).isZero();
        // 必须推：否则那块屏会一直以为自己还开着（它没有任何别的途径知道）
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));

        // 但不能因为「关着」就每 500ms 推一条 —— 静止态不是「在跑」，没有心跳重播的必要
        now.addAndGet(ShakeService.REFRESH_MS * 3);
        service.tick();
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));
    }

    // ==================================================================
    //  手动开轮模式（司仪点开始才开轮）
    // ==================================================================

    /** 装一个带运行态的服务，并切到手动模式 */
    private SiteRuntimeState manualRuntime() {
        SiteRuntimeState runtime = new SiteRuntimeState(); // 未装配持久层：persist() 直接返回
        ReflectionTestUtils.setField(service, "siteRuntimeState", runtime);
        runtime.setShakeManual(true);
        return runtime;
    }

    @Test
    @DisplayName("手动模式：不自动开局，到点结算后停住不接下一轮，只有司仪点了才开")
    void manualModeWaitsForHost() {
        manualRuntime();

        // ① 没人点开始：宾客来报到 / 使劲摇，也一直不开局（玩法是开放的，只是「还没开始」）
        ShakeStateDto idle = service.join("u1");
        assertThat(idle.getRoundId()).isZero();
        assertThat(idle.isRunning()).isFalse();
        assertThat(idle.isEnabled()).isTrue();
        assertThat(idle.isManual()).isTrue();
        assertThat(idle.getTotal()).isZero(); // 没开轮就不该有人出现在人数里
        service.tick();
        assertThat(service.state().getRoundId()).isZero();

        // ② 司仪点「开始新一轮」→ 起倒计时
        ShakeService.HostAction started = service.startRoundByHost();
        assertThat(started.isOk()).isTrue();
        assertThat(started.getMsg()).contains("已开始");
        ShakeStateDto round1 = service.state();
        assertThat(round1.getRoundId()).isEqualTo(1L);
        assertThat(round1.isRunning()).isTrue();
        assertThat(service.report("u1", 7).getTotalCount()).isEqualTo(7L);

        // ③ 到点自动结算（司仪不该一边主持一边盯秒表），榜单冻结
        now.set(round1.getEndAt() + 1);
        service.tick();
        ShakeStateDto settled = service.state();
        assertThat(settled.isRunning()).isFalse();
        assertThat(settled.getRanking()).hasSize(1);
        assertThat(settled.getRanking().get(0).getCount()).isEqualTo(7L);

        // ④ 结算后**停住**：冻结期满三倍时间也不开下一轮，榜单一直挂着等司仪宣布名次
        now.addAndGet(ShakeService.FREEZE_MS * 3);
        service.tick();
        service.tick();
        ShakeStateDto still = service.state();
        assertThat(still.getRoundId()).isEqualTo(1L);
        assertThat(still.isRunning()).isFalse();
        assertThat(still.getRanking()).hasSize(1); // 名次还在，没被清掉

        // ⑤ 司仪再点一次 → 新一轮，上一轮计数不跨轮累积
        assertThat(service.startRoundByHost().isOk()).isTrue();
        ShakeStateDto round2 = service.state();
        assertThat(round2.getRoundId()).isEqualTo(2L);
        assertThat(round2.isRunning()).isTrue();
        assertThat(round2.getTotalCount()).isZero();
        assertThat(round2.isActive()).isFalse();
    }

    @Test
    @DisplayName("手动模式的两个拒绝点：本轮在跑时不能重复开；未开放时不能开")
    void manualStartIsRejectedWithReason() {
        manualRuntime();

        // 未开放：开了也计不了数（report 第一行就挡回来），不如直接拒并说明先去开放
        config.getFeatures().setShakeGame(false);
        ShakeService.HostAction off = service.startRoundByHost();
        assertThat(off.isOk()).isFalse();
        assertThat(off.getMsg()).contains("未开放");
        assertThat(off.getState().getRoundId()).isZero();

        config.getFeatures().setShakeGame(true);
        assertThat(service.startRoundByHost().isOk()).isTrue();

        // 已在跑：重复点不能把这一轮重置掉（那会让摇到一半的宾客成绩凭空消失）
        ShakeService.HostAction dup = service.startRoundByHost();
        assertThat(dup.isOk()).isFalse();
        assertThat(dup.getMsg()).contains("正在进行中");
        assertThat(service.state().getRoundId()).isEqualTo(1L);
    }

    @Test
    @DisplayName("手动结束本轮：立刻结算；没轮次 / 已结算时给出可执行的说明而不是静默失败")
    void manualSettleIsRejectedWithReason() {
        SiteRuntimeState runtime = manualRuntime();

        // 一次都没开过
        ShakeService.HostAction none = service.settleRoundByHost();
        assertThat(none.isOk()).isFalse();
        assertThat(none.getMsg()).contains("还没有开始过");

        service.startRoundByHost();
        service.report("u1", 9);

        // 不等倒计时走完，司仪喊停 → 立刻结算
        ShakeService.HostAction stopped = service.settleRoundByHost();
        assertThat(stopped.isOk()).isTrue();
        assertThat(stopped.getMsg()).contains("已结束");
        ShakeStateDto frozen = service.state();
        assertThat(frozen.isRunning()).isFalse();
        assertThat(frozen.getRanking().get(0).getCount()).isEqualTo(9L);

        // 已经结算过了：再点一次不该报「成功」（司仪会以为又结算了一次）
        assertThat(service.settleRoundByHost().isOk()).isFalse();

        // 玩法被暂停时：没有进行中的轮次可结算
        runtime.setShakeEnabled(false);
        ShakeService.HostAction paused = service.settleRoundByHost();
        assertThat(paused.isOk()).isFalse();
        assertThat(paused.getMsg()).contains("未开放");
    }

    @Test
    @DisplayName("手动模式只管「谁来开局」：现场开关一关照样收摊（与 shakeEnabled 正交）")
    void manualModeDoesNotOverrideEnabled() {
        SiteRuntimeState runtime = manualRuntime();
        assertThat(service.startRoundByHost().isOk()).isTrue();
        assertThat(service.report("u1", 5).getTotalCount()).isEqualTo(5L);

        runtime.setShakeEnabled(false);
        service.tick();

        ShakeStateDto idle = service.state();
        assertThat(idle.isEnabled()).isFalse();
        assertThat(idle.getRoundId()).isZero(); // 收摊了，不是「停住等司仪」
        assertThat(idle.isActive()).isFalse();
        // 手动模式标记本身不受影响（它是「谁开局」，不是「能不能摇」）
        assertThat(idle.isManual()).isTrue();
    }

    @Test
    @DisplayName("切回自动模式：空闲态立刻自动开一轮（不会一直停在「等司仪」）")
    void switchingBackToAutoStartsImmediately() {
        SiteRuntimeState runtime = manualRuntime();
        service.tick();
        assertThat(service.state().getRoundId()).isZero();

        runtime.setShakeManual(false);
        service.tick();

        ShakeStateDto auto = service.state();
        assertThat(auto.getRoundId()).isEqualTo(1L);
        assertThat(auto.isRunning()).isTrue();
        assertThat(auto.isManual()).isFalse();
        // 而且结算期满后要自动接下一轮 —— 这才是「自动循环」。
        // 一次 tick 只推进一步（结算 → 冻结 → 开下一轮是两次），别指望一步到位
        now.set(auto.getEndAt() + 1);
        service.tick();
        assertThat(service.state().isRunning()).isFalse();
        now.addAndGet(ShakeService.FREEZE_MS + 1);
        service.tick();
        assertThat(service.state().getRoundId()).isEqualTo(2L);
        assertThat(service.state().isRunning()).isTrue();
    }

    @Test
    @DisplayName("手动模式结算榜要被心跳重播：现场「刷新一下大屏」很常见，名次不能因此丢了")
    void manualSettledRankingIsReplayed() {
        manualRuntime();
        service.startRoundByHost();
        service.report("u1", 4);
        now.set(service.state().getEndAt() + 1);
        service.tick();
        assertThat(service.state().isRunning()).isFalse();

        // 结算后静止：若心跳只按 running 判，这里一条都不推，
        // 大屏一刷新就再也拿不到名次（广播没有回放）
        Mockito.clearInvocations(session);
        now.addAndGet(ShakeService.REFRESH_MS + ShakeService.PUBLISH_INTERVAL_MS);
        service.tick();
        verify(session, times(1)).sendMessageToAll(any(), any(), any(), eq(DefinedCode.SHAKE));
        assertThat(service.state().getRanking()).hasSize(1);
    }

    private static User user(String nick) {
        User u = new User();
        u.setNickName(nick);
        u.setBan(false);
        return u;
    }

    /** 与 {@code effectiveFeatures()} 同形的开关快照（值直接来自 config） */
    @Test
    @DisplayName("单轮时长读生效值：管理台把 30 秒改成 45 秒，服务端轮次必须跟着变")
    void roundDurationFollowsEffectiveConfig() {
        // 「生效值 ≠ yaml 原值」是真实状态：覆盖值只深合并进 DTO，从不回写 SiteConfigProp。
        // 若实现读的是 SiteConfigProp，这里的轮次仍是 30 秒 —— 与小程序倒计时对不上，
        // 宾客会一直摇到倒计时归零之后，上报却全被 !running 丢掉。
        config.getMini().getShake().setDurationSec(30);
        effDurationSecOverride.set(45);

        ShakeStateDto s = service.report("u1", 1); // 首个上报顺带开局
        assertThat(s.getEndAt() - s.getStartAt()).isEqualTo(45_000L);
    }

    /**
     * 生效配置：features 与单轮时长都实时反映 {@code config}。
     *
     * <p>{@link #effDurationSecOverride} 与 config 分开，是为了能造出
     * 「生效值 ≠ yaml 原值」这个真实存在的状态（覆盖值只深合并进 DTO，从不回写）。
     */
    private PublicConfigDto effective() {
        int sec = effDurationSecOverride.get() > 0
                ? effDurationSecOverride.get()
                : config.getMini().getShake().getDurationSec();
        return new PublicConfigDto()
                .setFeatures(features())
                .setMini(new PublicConfigDto.Mini()
                        .setShake(new PublicConfigDto.Mini.MiniShake().setDurationSec(sec)));
    }

    private PublicConfigDto.Features features() {
        return new PublicConfigDto.Features()
                .setSendBullet(config.getFeatures().isSendBullet())
                .setShakeGame(config.getFeatures().isShakeGame());
    }
}
