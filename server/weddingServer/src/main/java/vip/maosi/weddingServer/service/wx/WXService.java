package vip.maosi.weddingServer.service.wx;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.json.JSONObject;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.WXUserInfoDto;
import vip.maosi.weddingServer.http.HttpClient;
import vip.maosi.weddingServer.meta.TokenProp;
import vip.maosi.weddingServer.service.UserService;

import java.util.Date;
import java.util.Map;

@Service
@Slf4j
public class WXService {
    @Autowired
    TokenProp tokenProp;
    @Autowired
    UserService userService;

    public synchronized String getOpenid(String code) {
        final var url = "https://api.weixin.qq.com/sns/jscode2session";
        final var mini = tokenProp.wechat == null ? null : tokenProp.wechat.miniProgram;
        if (mini == null || StringUtils.isBlank(mini.appId) || StringUtils.isBlank(mini.appSecret)) {
            // 早失败：以前这里会拼出空 appid 去问微信，拿回一个 40013，却因为不打印 errcode
            // 而在日志里只剩一行「微信获取openid: null」——现象和「code 失效」完全一样。
            log.warn("[微信登录] 小程序 appid/appsecret 未配置，无法静默登录"
                    + "（本地调试怎么配见 server/weddingServer/run-debug-backend.cjs 顶部说明）");
            return null;
        }
        final var params = Map.of(
                "appid", mini.appId,
                "secret", mini.appSecret,
                "js_code", code,
                "grant_type", "authorization_code"
        );
        String openid = null;
        try {
            final String response = HttpClient.get().get(url, params);
            if (response != null) {
                final var jo = new JSONObject(response);
                if (!jo.has("errcode") || jo.getInt("errcode") == 0) {
                    openid = jo.optString("openid");
                } else {
                    // 只打 appId 不打 secret。这几个码足够定位：
                    // 40013 appid 非法（多半是占位值没换成真值）/ 40125 secret 非法 / 40029 code 无效或重复使用
                    log.warn("[微信登录] jscode2session 失败：errcode={} errmsg={} appId={}",
                            jo.optInt("errcode"), jo.optString("errmsg"), mini.appId);
                }
            } else {
                log.warn("[微信登录] jscode2session 无响应（网络不通或被代理拦），appId={}", mini.appId);
            }
        } catch (Exception e) {
            log.error("微信获取openid失败", e);
        }
        log.info("微信获取openid: " + openid);
        return openid;
    }

    public String silentLogin(String code) {
        if (StringUtils.isEmpty(code)) return null;
        val openid = getOpenid(code);
        final User user = getUser(openid);
        if (user == null) {
            val newUser = new User()
                    .setLastLoginDate(new Date())
                    .setSignDate(new Date())
                    .setOpenid(openid);
            val save = userService.save(newUser);
            if (save) {
                return openid;
            }
            return null;
        }
        user.setLastLoginDate(new Date());
        val update = userService.updateById(user);
        if (update) {
            return openid;
        }
        return null;
    }

    public User getUser(String openid) {
        return userService.getOne(Wrappers.<User>lambdaQuery().eq(User::getOpenid, openid));
    }

    /**
     * 更新资料（身份已由 JWT 决定，openid 不再作为参数）。
     *
     * <p><b>语义：省略 = 不改，空串 = 也不改。</b>微信的头像、昵称是两次独立采集，
     * 只改昵称时必须不能把已有头像冲掉（反之亦然）—— 这是把「逐字段判空」放在服务端的原因：
     * 客户端漏传一个字段就丢资料，比严格校验更难查。
     *
     * <p>两者都空 = 这次没有任何要落的内容，返回 false（让调用方如实提示，而不是假装成功）。
     *
     * @return 是否更新成功
     */
    public boolean login(String openid, WXUserInfoDto userInfo) {
        val user = getUser(openid);
        if (user == null) return false;
        boolean dirty = false;
        user.setLastLoginDate(new Date());
        if (StringUtils.isNotBlank(userInfo.getNickName())) {
            user.setNickName(userInfo.getNickName());
            dirty = true;
        }
        if (StringUtils.isNotBlank(userInfo.getAvatarUrl())) {
            user.setAvatarUrl(userInfo.getAvatarUrl());
            dirty = true;
        }
        if (StringUtils.isNotBlank(userInfo.getCity())) user.setCity(userInfo.getCity());
        if (StringUtils.isNotBlank(userInfo.getProvince())) user.setProvince(userInfo.getProvince());
        if (StringUtils.isNotBlank(userInfo.getGender())) user.setGender(userInfo.getGender());
        // 一次资料都没填（两个字段都空）时，不当作成功——否则小程序会提示「保存成功」而实际没变
        if (!dirty) return false;
        return userService.updateById(user);
    }
}
