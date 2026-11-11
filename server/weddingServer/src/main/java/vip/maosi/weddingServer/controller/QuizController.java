package vip.maosi.weddingServer.controller;

import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.QuizStateDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.service.game.QuizService;

/**
 * 默契问答（小程序侧）。三个端点与摇一摇同构：
 * {@code /state} 公开读（大屏刷新后据此对齐）、{@code /join} 报到、{@code /answer} 提交答案。
 *
 * <p><b>答案不在下发载荷里</b>：{@code answerIndex} 只有在司仪点了「公布答案」之后才带，
 * 之前恒为 {@code -1}（理由见 {@link QuizService} 的类注释）。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Validated
@RestController
@RequestMapping("/quiz")
public class QuizController {

    @Autowired(required = false)
    QuizService quizService;

    /** 当前状态（公开读）：大屏与小程序首屏 / 断线重连后据此对齐 */
    @GetMapping("/state")
    public ResEntity<QuizStateDto> state() {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答未就绪");
        return RGenerator.resSuccess(quizService.state());
    }

    /** 进入页面报到（USER Token） */
    @GetMapping("/join")
    public ResEntity<QuizStateDto> join() {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答未就绪");
        return RGenerator.resSuccess(quizService.join(AuthContext.getOpenid()));
    }

    /**
     * 提交答案（USER Token）。
     *
     * @param index 所选选项下标；一人只记一次，重复提交是空操作
     */
    @PostMapping("/answer")
    public ResEntity<QuizStateDto> answer(@RequestParam(required = false) Integer index) {
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答未就绪");
        return RGenerator.resSuccess(quizService.answer(AuthContext.getOpenid(), index));
    }

    /** 兼容 GET 提交（小程序 request 的 GET 更省事，与摇一摇的 report 保持一致） */
    @GetMapping("/answer")
    public ResEntity<QuizStateDto> answerGet(@RequestParam(required = false) Integer index) {
        val openid = AuthContext.getOpenid();
        if (quizService == null) return RGenerator.resCustom(-1, "默契问答未就绪");
        return RGenerator.resSuccess(quizService.answer(openid, index));
    }
}
