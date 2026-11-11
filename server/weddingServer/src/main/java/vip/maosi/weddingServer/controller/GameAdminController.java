package vip.maosi.weddingServer.controller;

import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.game.CatchService;
import vip.maosi.weddingServer.service.game.QuizService;
import vip.maosi.weddingServer.service.game.VoteService;

import java.util.List;
import java.util.Map;

/**
 * 三款互动小游戏的<b>司仪控制台</b>接口（{@code /admin/api/games/**}）。
 *
 * <p><b>为什么单独一个控制器，而不是并进 ScreenController</b>：
 * 大屏控制那一页是「现场快捷」（弹幕 / 摇一摇 / 公告 / 中奖名单这类一键动作），
 * 位置紧张到要用像素算。而这三款游戏每个都要「设题目 + 设时长 + 开始 / 结束 / 公布」，
 * 塞进去会把快捷区挤垮。所以它们有自己的一页（管理台「互动游戏」Tab），
 * 接口也跟着独立 —— 职责边界与页面边界保持一致，将来加第四款游戏时不用去动大屏控制。
 *
 * <p><b>被拒绝时照样返 200</b>：与 {@code /screen/shake-start} 同一条规矩。
 * 「第 2 轮正在进行中，请先结束本轮」这种话要显示在页面上让司仪读，
 * 弹一个红色错误框会把处置说明盖住 —— 现场没人有空去猜错误码。
 *
 * <p>鉴权：路径在 {@code /admin/api/**} 下，由 {@code JwtAuthFilter} 统一要求 ADMIN，
 * <b>不要加进 jwt 白名单</b>。
 */
@RestController
@RequestMapping("/admin/api/games")
public class GameAdminController {

    @Autowired(required = false)
    QuizService quizService;
    @Autowired(required = false)
    CatchService catchService;
    @Autowired(required = false)
    VoteService voteService;
    @Autowired(required = false)
    SiteRuntimeState siteRuntimeState;

    // ==================================================================
    //  默契问答
    // ==================================================================

    /**
     * 开一轮问答。
     *
     * @param body {@code {question, options:[...], answerIndex, durationSec}}，全可省略
     *             （省略 = 沿用上一题 / 默认 45 秒）
     */
    @PostMapping("/quiz/start")
    public ResEntity<Object> quizStart(@RequestBody(required = false) Map<String, Object> body) {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答服务未就绪，请稍后重试");
        val q = str(body, "question");
        val opts = options(body);
        val answer = intOf(body, "answerIndex");
        val sec = intOf(body, "durationSec");
        val res = quizService.start(q, opts, answer, sec);
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    /** 结束本轮（立刻结算，不等倒计时） */
    @PostMapping("/quiz/stop")
    public ResEntity<Object> quizStop() {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答服务未就绪，请稍后重试");
        val res = quizService.stop();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    /** 公布答案：大屏把正确项标出来 */
    @PostMapping("/quiz/reveal")
    public ResEntity<Object> quizReveal() {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答服务未就绪，请稍后重试");
        val res = quizService.reveal();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    /** 收起大屏上的问答层（清掉榜单） */
    @PostMapping("/quiz/clear")
    public ResEntity<Object> quizClear() {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答服务未就绪，请稍后重试");
        val res = quizService.clearByHost();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    /** 现场开关：此刻开不开（致辞等环节一键静音） */
    @PostMapping("/quiz/switch")
    public ResEntity<Object> quizSwitch(@RequestParam boolean on) {
        if (siteRuntimeState == null) return RGenerator.resCustom(-1, "运行态未就绪，请稍后重试");
        siteRuntimeState.setQuizEnabled(on);
        val msg = on ? "默契问答已开放" : "默契问答已暂停（大屏上的题目已收起）";
        return RGenerator.resSuccess(msg, on);
    }

    // ==================================================================
    //  接福气
    // ==================================================================

    /** 开一轮（body 可带 {@code durationSec}） */
    @PostMapping("/catch/start")
    public ResEntity<Object> catchStart(@RequestBody(required = false) Map<String, Object> body) {
        if (catchService == null) return RGenerator.resCustom(-1, "接福气服务未就绪，请稍后重试");
        val res = catchService.start(intOf(body, "durationSec"));
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    @PostMapping("/catch/stop")
    public ResEntity<Object> catchStop() {
        if (catchService == null) return RGenerator.resCustom(-1, "接福气服务未就绪，请稍后重试");
        val res = catchService.stop();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    @PostMapping("/catch/clear")
    public ResEntity<Object> catchClear() {
        if (catchService == null) return RGenerator.resCustom(-1, "接福气服务未就绪，请稍后重试");
        val res = catchService.clearByHost();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    @PostMapping("/catch/switch")
    public ResEntity<Object> catchSwitch(@RequestParam boolean on) {
        if (siteRuntimeState == null) return RGenerator.resCustom(-1, "运行态未就绪，请稍后重试");
        siteRuntimeState.setCatchEnabled(on);
        val msg = on ? "接福气已开放" : "接福气已暂停（大屏上的福气榜已收起）";
        return RGenerator.resSuccess(msg, on);
    }

    // ==================================================================
    //  心动投票
    // ==================================================================

    /** 发起一轮投票：{@code {question, optionA, optionB, durationSec}} */
    @PostMapping("/vote/start")
    public ResEntity<Object> voteStart(@RequestBody(required = false) Map<String, Object> body) {
        if (voteService == null) return RGenerator.resCustom(-1, "心动投票服务未就绪，请稍后重试");
        val res = voteService.start(str(body, "question"), str(body, "optionA"), str(body, "optionB"),
                intOf(body, "durationSec"));
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    /** 结束并公布结果 */
    @PostMapping("/vote/stop")
    public ResEntity<Object> voteStop() {
        if (voteService == null) return RGenerator.resCustom(-1, "心动投票服务未就绪，请稍后重试");
        val res = voteService.stop();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    @PostMapping("/vote/clear")
    public ResEntity<Object> voteClear() {
        if (voteService == null) return RGenerator.resCustom(-1, "心动投票服务未就绪，请稍后重试");
        val res = voteService.clearByHost();
        return RGenerator.resSuccess(res.getMsg(), res.getState());
    }

    @PostMapping("/vote/switch")
    public ResEntity<Object> voteSwitch(@RequestParam boolean on) {
        if (siteRuntimeState == null) return RGenerator.resCustom(-1, "运行态未就绪，请稍后重试");
        siteRuntimeState.setVoteEnabled(on);
        val msg = on ? "心动投票已开放" : "心动投票已暂停（大屏上的投票已收起）";
        return RGenerator.resSuccess(msg, on);
    }

    // ==================================================================
    //  参数读取（宽松处理：缺字段一律按「没传」而不是报错）
    // ==================================================================

    private static String str(Map<String, Object> body, String key) {
        if (body == null) return null;
        val v = body.get(key);
        return v == null ? null : String.valueOf(v);
    }

    private static Integer intOf(Map<String, Object> body, String key) {
        if (body == null) return null;
        val v = body.get(key);
        if (v == null) return null;
        if (v instanceof Number n) return n.intValue();
        try {
            return Integer.parseInt(String.valueOf(v).trim());
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static List<String> options(Map<String, Object> body) {
        if (body == null) return null;
        val v = body.get("options");
        if (!(v instanceof List<?> list) || list.isEmpty()) return null;
        val out = new java.util.ArrayList<String>(list.size());
        for (val item : list) {
            if (item != null) out.add(String.valueOf(item).trim());
        }
        return out.isEmpty() ? null : out;
    }
}
