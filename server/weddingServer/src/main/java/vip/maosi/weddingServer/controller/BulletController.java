package vip.maosi.weddingServer.controller;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import lombok.val;
import org.apache.commons.lang3.tuple.Pair;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.domain.Bullet;
import vip.maosi.weddingServer.dto.BulletDto;
import vip.maosi.weddingServer.dto.BulletManageDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.service.BulletSendGuard;
import vip.maosi.weddingServer.service.BulletService;
import vip.maosi.weddingServer.service.ScreenService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.service.wx.WXService;
import vip.maosi.weddingServer.service.wx.WeMsgCheck;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * 弹幕相关接口
 */
@Validated
@RestController
@RequestMapping("/bullet")
public class BulletController {

    @Autowired
    BulletService bulletService;
    @Autowired
    UserService userService;
    @Autowired
    WXService wxService;
    @Autowired
    SessionManagerUtils sessionManagerUtils;
    @Autowired
    WeMsgCheck weMsgCheck;

    /** 弹幕运行时开关：现场静默时拒收新弹幕（docs/06 §4.7，Q12） */
    @Autowired
    SiteRuntimeState siteRuntimeState;

    /** 回放要避开「已清屏」的那部分历史，清屏时刻记在这里 */
    @Autowired
    ScreenService screenService;

    /**
     * 发送预校验（docs/01 P2-1：长度 / 频率）。客户端可被绕过，服务端必须兜底强制。
     * 字段带默认实例：standalone 单测（不装配 Spring）直接用默认实例，生产由 Spring 注入单例。
     */
    @Autowired(required = false)
    BulletSendGuard sendGuard = new BulletSendGuard();

    /**
     * 最近弹幕回放（大屏专用，公开读）。
     *
     * <p>大屏刷新 / 断线重连后本地队列是空的，只靠 WS 只能收到「之后」的弹幕，
     * 屏上会静止一片。这里给大屏一份「刚刚发生过什么」，由前端按轨道节奏逐条重放。
     *
     * <p>不按用户身份过滤（大屏没有 USER Token，且弹幕本来就是全屏公开内容）；
     * 但会剔除**已被禁用用户**的弹幕，见 {@link BulletService#recentForPlayback(int)}。
     *
     * @param limit 期望条数，默认 20（服务端夹到 1~50）
     */
    @GetMapping("/recent")
    public ResEntity<List<BulletDto>> recent(@RequestParam(required = false, defaultValue = "20") Integer limit) {
        return RGenerator.resSuccess(bulletService.recentForPlayback(
                limit == null ? 20 : limit, screenService.getLastClearBulletsAt()));
    }

    /**
     * 分页获取自己发送的弹幕列表（身份取自 JWT）
     *
     * @param pageNum  页码
     * @param pageSize 分页大小
     * @return
     */
    @GetMapping("/getBulletsByOpenid")
    public ResEntity<Page<Bullet>> getBulletsByOpenid(@RequestParam @Min(message = "不能小于1", value = 1) Integer pageNum,
                                                      @RequestParam @Min(message = "不能小于1", value = 1) Integer pageSize) {
        val openid = AuthContext.getOpenid();
        val user = wxService.getUser(openid);
        if (user == null) return RGenerator.resCustom(-1, "用户不存在");
        val page = bulletService.page(new Page<>(pageNum, pageSize),
                Wrappers.<Bullet>lambdaQuery()
                        .eq(Bullet::getUid, user.getId())
                        .orderByDesc(Bullet::getDate));
        return RGenerator.resSuccess(page);
    }

    /**
     * 获取所有用户发布的弹幕,flag为1 不返回禁用的用户
     *
     * @param pageNum
     * @param pageSize
     * @return
     */
    @GetMapping("/getBulletList")
    public ResEntity<List<BulletManageDto>> getBulletList(@RequestParam @Min(message = "不能小于1", value = 1) Integer pageNum,
                                                          @RequestParam @Min(message = "不能小于1", value = 1) Integer pageSize,
                                                          @RequestParam(required = false) Integer flag) {
        val page = bulletService.page(new Page<>(pageNum, pageSize),
                Wrappers.<Bullet>lambdaQuery()
                        .orderByDesc(Bullet::getDate));
        val list = new ArrayList<BulletManageDto>();
        for (Bullet bullet : page.getRecords()) {
            val bulletManageDto = new BulletManageDto();
            BeanUtils.copyProperties(bullet, bulletManageDto);
            val bulletItem = bulletService.getById(bullet.getId());
            val user = userService.getById(bulletItem.getUid());
            if (user == null) continue;
            if (user.getBan() == null) bulletManageDto.setIsUserBan(false);
            else {
                bulletManageDto.setIsUserBan(user.getBan());
                if (user.getBan()) {
                    if (flag == 1)
                        continue;
                }
            }
            bulletManageDto.setNickName(user.getNickName());
            bulletManageDto.setAvatarUrl(user.getAvatarUrl());
            list.add(bulletManageDto);
        }
        return RGenerator.resSuccess(list);
    }


    /**
     * 禁用用户
     *
     * @return
     */
    @GetMapping("/banUserByBulletId")
    public ResEntity<String> banUserByBulletId(@RequestParam @Min(message = "不能小于1", value = 1) Integer bulletId,
                                               @RequestParam Boolean isBan) {
        Pair<Integer, String> pair;
        if (isBan) {
            pair = bulletService.banUserByBulletId(bulletId);
        } else {
            pair = bulletService.runUserByBulletId(bulletId);
        }
        if (pair.getLeft() == 0) return RGenerator.resSuccess(pair.getRight());
        return RGenerator.resCustom(pair.getLeft(), pair.getRight());
    }

    /**
     * 发送弹幕（身份取自 JWT）
     *
     * @param text 发送文本
     * @return
     */
    @GetMapping("/sendBullet")
    public ResEntity<String> sendBullet(@RequestParam @NotBlank(message = "发送内容不能为空") String text) {
        val openid = AuthContext.getOpenid();
        val user = wxService.getUser(openid);
        if (user == null) return RGenerator.resCustom(-1, "用户不存在");
        if (user.getBan() != null && user.getBan()) return RGenerator.resCustom(-3, "用户已禁用");
        // 运行态弹幕开关关闭时拒收（新增的唯一行为变化；成功路径行为不变）
        if (!siteRuntimeState.isBulletEnabled()) return RGenerator.resCustom(-5, "弹幕已关闭");
        // 服务端强制预校验（P2-1）：长度上限 + 按用户 2 秒发送节流。
        // 限制不许只在客户端做——客户端不理会就能绕过，这里兜底。
        val reject = sendGuard.check(openid, text);
        if (reject != null) return RGenerator.resCustom(reject.code(), reject.message());
        // 检测是否违规
        //  Pair<Integer, String> pair = weMsgCheck.checkMessage(openid, WeContentScene.COMMENT, text);
        //  if (pair.getLeft() != 0) return RGenerator.resCustom(-4, pair.getRight());
        val bullet = new Bullet()
                .setDate(new Date())
                .setUid(user.getId())
                .setText(text);
        val save = bulletService.save(bullet);
        if (save) {
            // 落库成功才记节流时刻：失败不占用额度，用户可立即重试
            sendGuard.markSent(openid);
            val bulletDto = new BulletDto();
            bulletDto.setUrl(user.getAvatarUrl())
                    .setNickName(user.getNickName())
                    .setText(text);
            sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "发送弹幕",
                    JsonUtils.toJson(bulletDto),
                    DefinedCode.BULLET);
            return RGenerator.resSuccess("发送成功");
        }
        return RGenerator.resCustom(-2, "发送失败");
    }
}
