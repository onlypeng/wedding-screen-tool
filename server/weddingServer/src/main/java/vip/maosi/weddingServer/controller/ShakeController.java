package vip.maosi.weddingServer.controller;

import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.dto.ShakeStateDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.service.ShakeService;

/**
 * 摇一摇：全场一起摇手机，大屏实时出榜单。
 *
 * <p>三个端点各司其职：
 * <ul>
 *   <li>{@code /state} <b>公开读</b> —— 大屏打开/刷新后据此对齐（不受客户端时钟影响，
 *       倒计时用返回的 {@code serverTs} 校正），小程序也用它渲染本轮的实时名次；</li>
 *   <li>{@code /join} 进入页面时报到（预热心资料，第一次摇动就能立刻进榜）；</li>
 *   <li>{@code /report} 摇动计数上报（增量）。</li>
 * </ul>
 *
 * <p><b>权威计数在服务端</b>：上报只是「客户端说它摇了 N 下」，服务端会夹取单次增量上限、
 * 并限制单人单轮总量。客户端不理会限制也只能摇到上限，榜单不会被改包刷爆。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
@Validated
@RestController
@RequestMapping("/shake")
public class ShakeController {

    @Autowired
    ShakeService shakeService;

    /**
     * 当前轮次状态（公开读）。大屏与小程序都用它做首屏 / 断线重连后的对齐。
     */
    @GetMapping("/state")
    public ResEntity<ShakeStateDto> state() {
        return RGenerator.resSuccess(shakeService.state());
    }

    /**
     * 报到（USER Token）：进入摇一摇页面时调用一次。
     *
     * @return 当前轮次状态
     */
    @GetMapping("/join")
    public ResEntity<ShakeStateDto> join() {
        val openid = AuthContext.getOpenid();
        return RGenerator.resSuccess(shakeService.join(openid));
    }

    /**
     * 上报摇动次数（USER Token）。
     *
     * @param count 本次累计增量（客户端可 1 次一报，也可累积几十次一报以减少请求量）；
     *              非法值按 1 处理，超过 {@value ShakeService#MAX_DELTA} 按上限夹取
     * @return 上报后的轮次状态（小程序可据此立刻刷新自己的名次）
     */
    @GetMapping("/report")
    public ResEntity<ShakeStateDto> report(@RequestParam(required = false) Integer count) {
        val openid = AuthContext.getOpenid();
        return RGenerator.resSuccess(shakeService.report(openid, count));
    }
}
