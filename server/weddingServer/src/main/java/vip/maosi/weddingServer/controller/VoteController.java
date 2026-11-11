package vip.maosi.weddingServer.controller;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.VoteStateDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.service.game.VoteService;

/**
 * 心动投票（小程序侧）：司仪发起二选一，宾客投一票，大屏实时出比例。
 *
 * <p>可改投，以最后一次为准（服务端会先把旧票从原阵营扣掉）。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Validated
@RestController
@RequestMapping("/vote")
public class VoteController {

    @Autowired(required = false)
    VoteService voteService;

    /** 当前状态（公开读） */
    @GetMapping("/state")
    public ResEntity<VoteStateDto> state() {
        if (voteService == null) return RGenerator.resCustom(-1, "心动投票未就绪");
        return RGenerator.resSuccess(voteService.state());
    }

    /** 进入页面报到（USER Token） */
    @GetMapping("/join")
    public ResEntity<VoteStateDto> join() {
        if (voteService == null) return RGenerator.resCustom(-1, "心动投票未就绪");
        return RGenerator.resSuccess(voteService.join(AuthContext.getOpenid()));
    }

    /**
     * 投票（USER Token）。
     *
     * @param index 0 = 选项 A，1 = 选项 B；其余值按 A 处理
     */
    @GetMapping("/pick")
    public ResEntity<VoteStateDto> pick(@RequestParam(required = false) Integer index) {
        if (voteService == null) return RGenerator.resCustom(-1, "心动投票未就绪");
        return RGenerator.resSuccess(voteService.pick(AuthContext.getOpenid(), index));
    }
}
