package vip.maosi.weddingServer.service.game;

import lombok.val;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.wx.WXService;

import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 三款互动小游戏的公共契约测试。
 *
 * <p>这里钉的都是「不报错、只是现场不对」的那类规则：
 * 自动开轮、答案外泄、改票虚高、倒计时外面交的答案 —— 每一条单看都不影响编译，
 * 中了就是现场事故。
 *
 * <p>装配方式沿用 {@code ShakeServiceTest}：服务直接 new，用
 * {@link ReflectionTestUtils} 塞依赖，时钟可推进（不 sleep）。
 */
class GameServicesTest {

    private final AtomicLong now = new AtomicLong(1_700_000_000_000L);

    private SiteConfigProp config;
    private SiteRuntimeState runtime;
    private SitePublicConfigService configService;

    private QuizService quiz;
    private CatchService catchGame;
    private VoteService vote;

    @BeforeEach
    void setUp() {
        config = new SiteConfigProp();
        runtime = new SiteRuntimeState();
        configService = Mockito.mock(SitePublicConfigService.class);
        Mockito.when(configService.effectiveFeatures()).thenAnswer(inv -> new PublicConfigDto.Features()
                .setSendBullet(config.getFeatures().isSendBullet())
                .setShakeGame(config.getFeatures().isShakeGame())
                .setQuizGame(config.getFeatures().isQuizGame())
                .setCatchGame(config.getFeatures().isCatchGame())
                .setVoteGame(config.getFeatures().isVoteGame()));

        WXService wx = Mockito.mock(WXService.class);
        Mockito.when(wx.getUser(Mockito.anyString())).thenAnswer(inv -> {
            val u = new User();
            u.setNickName(inv.getArgument(0, String.class));
            u.setAvatarUrl("");
            return u;
        });

        quiz = new QuizService();
        catchGame = new CatchService();
        vote = new VoteService();
        for (val svc : List.of(quiz, catchGame, vote)) {
            ReflectionTestUtils.setField(svc, "siteConfigProp", config);
            ReflectionTestUtils.setField(svc, "sitePublicConfigService", configService);
            ReflectionTestUtils.setField(svc, "siteRuntimeState", runtime);
            ReflectionTestUtils.setField(svc, "wxService", wx);
            svc.setClock(now::get);
        }
    }

    // ==================================================================
    //  公共：恒为「司仪开轮」
    // ==================================================================

    @Test
    @DisplayName("没人点开始就一直不开局：tick 多次仍是 roundId=0（三款都是环节型玩法）")
    void neverAutoStarts() {
        for (int i = 0; i < 5; i++) {
            now.addAndGet(1000L);
            quiz.tick();
            catchGame.tick();
            vote.tick();
        }
        assertThat(quiz.state().getRoundId()).isZero();
        assertThat(catchGame.state().getRoundId()).isZero();
        assertThat(vote.state().getRoundId()).isZero();
    }

    @Test
    @DisplayName("开一轮后到点自动结算，但结算后不自动接下一轮（要等司仪）")
    void settlesButDoesNotAutoAdvance() {
        val res = catchGame.start(10);
        assertThat(res.isOk()).isTrue();
        assertThat(catchGame.state().isRunning()).isTrue();

        now.addAndGet(10_000L);
        catchGame.tick();
        assertThat(catchGame.state().isRunning()).isFalse();

        // 越过结算展示期也不该自己开下一轮
        now.addAndGet(AbstractRoundGameService.FREEZE_MS + 1000L);
        catchGame.tick();
        assertThat(catchGame.state().getRoundId()).isEqualTo(1L);
        assertThat(catchGame.state().isRunning()).isFalse();
    }

    @Test
    @DisplayName("玩法未开放时开始被拒，且文案说清原因（不是干巴巴的 false）")
    void refusesWhenClosed() {
        config.getFeatures().setQuizGame(false);
        val res = quiz.start("题", List.of("A", "B"), 0, 30);
        assertThat(res.isOk()).isFalse();
        assertThat(res.getMsg()).contains("未开放");
    }

    @Test
    @DisplayName("本轮进行中再点开始会被拒：中途重开会让已经答过的人凭空失去成绩")
    void refusesSecondStartWhileRunning() {
        catchGame.start(30);
        val res = catchGame.start(30);
        assertThat(res.isOk()).isFalse();
        assertThat(res.getMsg()).contains("正在进行中");
    }

    @Test
    @DisplayName("关闭玩法时主动收摊：roundId 归零，大屏上的榜单不会永远挂着")
    void clearsWhenDisabled() {
        catchGame.start(30);
        catchGame.report("u1", 3);
        assertThat(catchGame.state().getTotal()).isEqualTo(1);

        config.getFeatures().setCatchGame(false);
        catchGame.tick();
        assertThat(catchGame.state().getRoundId()).isZero();
        assertThat(catchGame.state().getTotal()).isZero();
    }

    // ==================================================================
    //  默契问答
    // ==================================================================

    @Test
    @DisplayName("未公布答案前 answerIndex 恒为 -1：答案不能出现在下发载荷里")
    void hidesAnswerUntilRevealed() {
        quiz.start("谁先表白？", List.of("新郎", "新娘"), 1, 30);
        assertThat(quiz.state().getAnswerIndex()).isEqualTo(-1);

        quiz.reveal();
        assertThat(quiz.state().getAnswerIndex()).isEqualTo(1);
    }

    @Test
    @DisplayName("答对的进榜、答错的不进；榜单按先后排")
    void ranksCorrectAnswersByTime() {
        quiz.start("谁先表白？", List.of("新郎", "新娘"), 1, 60);

        quiz.answer("u1", 0); // 错
        now.addAndGet(1000L);
        quiz.answer("u2", 1); // 对
        now.addAndGet(1000L);
        quiz.answer("u3", 1); // 对

        val s = quiz.state();
        assertThat(s.getRanking()).hasSize(2);
        assertThat(s.getRanking().get(0).getNickName()).isEqualTo("u2");
        assertThat(s.getRanking().get(1).getNickName()).isEqualTo("u3");
        assertThat(s.getCorrectCount()).isEqualTo(2);
        assertThat(s.getTotal()).isEqualTo(3);
    }

    @Test
    @DisplayName("倒计时外面交的答案一律不收：否则「司仪还没喊开始就有人满分」")
    void rejectsAnswersOutsideRound() {
        // 未开局
        quiz.answer("u1", 0);
        assertThat(quiz.state().getTotal()).isZero();

        quiz.start("题", List.of("A", "B"), 0, 10);
        now.addAndGet(10_000L);
        quiz.tick(); // 到点结算

        quiz.answer("u2", 0);
        assertThat(quiz.state().getRanking()).isEmpty();
    }

    @Test
    @DisplayName("一人只记一次：重复提交既不会覆盖也不会累加（改包刷榜无效）")
    void oneAnswerPerPerson() {
        quiz.start("题", List.of("A", "B"), 0, 60);
        quiz.answer("u1", 0);
        val first = quiz.state().getRanking().size();
        quiz.answer("u1", 1); // 想改答案
        assertThat(quiz.state().getRanking()).hasSize(first);
    }

    // ==================================================================
    //  接福气
    // ==================================================================

    @Test
    @DisplayName("上报计数并夹取上限：改包狂点也只能到上限")
    void clampsReportedCount() {
        catchGame.start(30);
        for (int i = 0; i < 200; i++) catchGame.report("u1", CatchService.MAX_DELTA);
        assertThat(catchGame.state().getRanking().get(0).getCount()).isEqualTo(CatchService.MAX_PER_ROUND);
    }

    @Test
    @DisplayName("未开局时上报无效：连计数项都不建（不然人数涨而榜单永远空）")
    void ignoresReportBeforeStart() {
        catchGame.report("u1", 3);
        assertThat(catchGame.state().getTotal()).isZero();
        assertThat(catchGame.state().getRanking()).isEmpty();
    }

    // ==================================================================
    //  心动投票
    // ==================================================================

    @Test
    @DisplayName("改票以最后一次为准，总数不会虚高")
    void switchingVoteDoesNotInflateTotal() {
        vote.start("谁做饭？", "新郎", "新娘", 60);
        vote.pick("u1", 0);
        vote.pick("u2", 0);
        assertThat(vote.state().getCountA()).isEqualTo(2);

        vote.pick("u1", 1); // 改投
        val s = vote.state();
        assertThat(s.getCountA()).isEqualTo(1);
        assertThat(s.getCountB()).isEqualTo(1);
        assertThat(s.getTotalCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("未开局时投票无效；结束后结果留在屏上等司仪宣布")
    void ignoresVoteOutsideRoundAndKeepsResult() {
        vote.pick("u1", 0);
        assertThat(vote.state().getTotalCount()).isZero();

        vote.start("谁做饭？", "新郎", "新娘", 10);
        vote.pick("u1", 1);
        now.addAndGet(10_000L);
        vote.tick();

        val s = vote.state();
        assertThat(s.isRunning()).isFalse();
        assertThat(s.getCountB()).isEqualTo(1);
        assertThat(s.isRevealed()).isTrue(); // 结束即公布，司仪念的就是这个
    }
}
