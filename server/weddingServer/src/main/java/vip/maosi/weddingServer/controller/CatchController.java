package vip.maosi.weddingServer.controller;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.CatchStateDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.service.game.CatchService;

/**
 * 接福气（小程序侧）：司仪开一轮，手机点福袋，服务端记分并出榜。
 *
 * <p>福袋的飘落由<b>客户端自己生成</b>：一轮 30 秒里每个客户端会飘出几十个，
 * 若由服务端下发位置，全员几百人就是每秒几万条消息。服务端只认结果。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Validated
@RestController
@RequestMapping("/catch")
public class CatchController {

    @Autowired(required = false)
    CatchService catchService;

    /** 当前状态（公开读） */
    @GetMapping("/state")
    public ResEntity<CatchStateDto> state() {
        if (catchService == null) return RGenerator.resCustom(-1, "接福气未就绪");
        return RGenerator.resSuccess(catchService.state());
    }

    /** 进入页面报到（USER Token） */
    @GetMapping("/join")
    public ResEntity<CatchStateDto> join() {
        if (catchService == null) return RGenerator.resCustom(-1, "接福气未就绪");
        return RGenerator.resSuccess(catchService.join(AuthContext.getOpenid()));
    }

    /**
     * 上报「点中了几个」（USER Token，增量）。
     *
     * @param count 增量；非正数按 1，超过 {@code CatchService.MAX_DELTA} 按上限夹取
     */
    @GetMapping("/report")
    public ResEntity<CatchStateDto> report(@RequestParam(required = false) Integer count) {
        if (catchService == null) return RGenerator.resCustom(-1, "接福气未就绪");
        return RGenerator.resSuccess(catchService.report(AuthContext.getOpenid(), count));
    }
}
