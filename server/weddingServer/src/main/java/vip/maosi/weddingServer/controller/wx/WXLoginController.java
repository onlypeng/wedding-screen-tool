package vip.maosi.weddingServer.controller.wx;

import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.LoginVo;
import vip.maosi.weddingServer.dto.WXUserInfoDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.security.AuthContext;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.AvatarService;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.service.wx.WXService;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;

import java.io.IOException;
import java.util.Date;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 微信登录相关接口。
 *
 * <p>silentLogin 校验微信 code 后签发 USER Token；login/getUserInfo 的身份一律
 * 从 JWT（{@link AuthContext}）解析，不再依赖 openid 请求头。
 *
 * <p>头像上传也挂在这里：它是「宾客自己的图片资产」（落 {@link AvatarService} 的独立目录，
 * 不进媒体库），而且与 {@link WXService#login} 一样以 JWT 身份为准，归到一处最好找。
 */
@RestController
@Validated
@RequestMapping("/wx")
public class WXLoginController {

    @Autowired
    WXService wxService;
    @Autowired
    UserService userService;
    @Autowired
    JwtTokenService jwtTokenService;
    @Autowired
    JwtProp jwtProp;

    /** 只用于「登录失败时把原因说清楚」——凭证没配和 code 失效要分开讲 */
    @Autowired
    SitePublicConfigService sitePublicConfigService;

    /**
     * 头像上传：落 {@code AvatarService} 的独立目录（<b>不进媒体库</b>），
     * 再把 {@code /avatar/raw/{uid}} 写回用户信息。
     */
    @Autowired
    AvatarService avatarService;

    /**
     * 只用来清理「历史头像」：早期头像复用了图片库（{@code group_name='avatar'}），
     * 这些行至今还躺在媒体库里。用户下次换头像时顺手删掉自己那一条，
     * 媒体库就彻底回到「只有婚礼照片」的状态。新头像不再写这里。
     */
    @Autowired
    ImageService imageService;

    /** 头像大小上限（2 MB）：头像只用几百像素，超过的基本是选错了原图 */
    private static final long AVATAR_MAX_BYTES = 2L * 1024 * 1024;

    /** 从旧的头像直链里取出图片 id（用于换头像时把上一张删掉，避免图片库无限长胖） */
    private static final Pattern AVATAR_RAW_ID = Pattern.compile("/image/raw/(\\d+)$");

    /**
     * 静默登录：校验 code 换取 openid，并签发 USER Token。
     *
     * @param code 微信登录 code
     * @return data = {token, openid, role:"USER", expiresIn:604800}
     */
    @GetMapping("/silentLogin")
    public ResEntity<LoginVo> silentLogin(@RequestParam String code) {
        val openid = wxService.silentLogin(code);
        if (StringUtils.isNotEmpty(openid)) {
            val user = wxService.getUser(openid);
            val uid = user == null ? null : user.getId();
            val token = jwtTokenService.signUser(openid, uid);
            val loginVo = new LoginVo()
                    .setToken(token)
                    .setOpenid(openid)
                    .setRole(JwtTokenService.ROLE_USER)
                    .setExpiresIn(jwtProp.getUserExpire());
            return RGenerator.resSuccess("静默登录成功", loginVo);
        }
        // 凭证是占位值 / 没填时，微信只会回 errcode 40013，客户端看到的也是这句
        // 「静默登录失败，请重试」—— 现场据此排查必然走偏（前科：`test-mini-appid`）。
        // 这里先把「服务端没配密钥」这一支单独讲明白，剩下的才是真的 code 问题。
        if (!sitePublicConfigService.isMiniProgramConfigured()) {
            return RGenerator.resCustom(-2, "服务端未配置小程序 AppID/AppSecret，无法登录");
        }
        return RGenerator.resCustom(-1, "静默登录失败，请重试");
    }

    /**
     * 获取头像昵称（身份取自 JWT），成功后重新签发 USER Token。
     *
     * @param userInfo 用户信息
     * @return data = {token, openid, role:"USER", expiresIn:604800}
     */
    @PostMapping("/login")
    public ResEntity<LoginVo> login(@RequestBody @Validated WXUserInfoDto userInfo) {
        val openid = AuthContext.getOpenid();
        val uid = AuthContext.getUid();
        val login = wxService.login(openid, userInfo);
        if (login) {
            val token = jwtTokenService.signUser(openid, uid);
            val loginVo = new LoginVo()
                    .setToken(token)
                    .setOpenid(openid)
                    .setRole(JwtTokenService.ROLE_USER)
                    .setExpiresIn(jwtProp.getUserExpire());
            return RGenerator.resSuccess("登录成功", loginVo);
        }
        return RGenerator.resCustom(-1, "登录失败,请重试");
    }


    /**
     * 上传头像（身份取自 JWT）。
     *
     * <p>存在的理由：微信已停用 {@code wx.getUserProfile} 下发真实头像昵称，改用
     * 「头像昵称填写能力」（{@code <button open-type="chooseAvatar">}）。它给的是
     * **本地临时文件路径**，既不能入库（重启即失效）、也不能给大屏用（大屏不认 wxfile://）。
     * 所以这里落一份到本站，并把可公网访问的直链写回用户 —— 大屏弹幕上的头像
     * 就是按这个地址取的。
     *
     * <p><b>头像不进媒体库</b>：落 {@link AvatarService} 的独立目录（{@code ./data/avatar}），
     * 不再是图片库的一行。媒体库要留给婚礼方自己的照片资产 —— 宾客头像混在里面，
     * 现场挑图时一屏自拍夹在婚礼照片中间，既慢又容易选错。
     *
     * @param file multipart 字段名固定为 {@code file}
     * @return data = 头像直链 {@code /avatar/raw/{uid}}
     */
    @PostMapping("/avatar")
    public ResEntity<String> uploadAvatar(@RequestParam("file") MultipartFile file) throws IOException {
        val openid = AuthContext.getOpenid();
        val user = wxService.getUser(openid);
        if (user == null) return RGenerator.resCustom(-1, "用户不存在");
        if (user.getBan() != null && user.getBan()) return RGenerator.resCustom(-6, "已被禁用，无法修改资料");
        if (file == null || file.isEmpty()) return RGenerator.resCustom(-2, "头像不能为空");
        val contentType = file.getContentType();
        if (contentType == null || !contentType.toLowerCase().startsWith("image/")) {
            return RGenerator.resCustom(-3, "请选择图片文件");
        }
        if (file.getSize() > AVATAR_MAX_BYTES) return RGenerator.resCustom(-4, "头像不能超过 2MB");

        val uid = user.getId();
        if (uid == null) return RGenerator.resCustom(-1, "用户不存在");

        // 落独立目录（覆盖式：同一 uid 永远写同一对文件，不会留下垃圾）——不进媒体库
        String avatarUrl;
        try {
            avatarUrl = avatarService.save(uid, file);
        } catch (IOException e) {
            return RGenerator.resCustom(-5, "上传失败");
        }

        // 顺手清掉历史那张：早期版本把头像存进了图片库（group_name='avatar'），
        // 这些行至今还占着媒体库。只认自己这条 user 记录上现存的 /image/raw/{id} 直链，
        // 误删他人图片的风险面为零；解析不出来就跳过，不因清理失败影响主流程。
        val old = user.getAvatarUrl();
        if (StringUtils.isNotBlank(old)) {
            Matcher m = AVATAR_RAW_ID.matcher(old.trim());
            if (m.find()) {
                try {
                    imageService.removeById(Integer.valueOf(m.group(1)));
                } catch (Exception ignored) {
                    // 旧头像已不存在 / 类型异常：清理是顺手优化，失败不该让用户换不了头像
                }
            }
        }

        // 只更新点名的两列，绝不整实体回写
        val updated = userService.update(
                Wrappers.<User>lambdaUpdate()
                        .eq(User::getId, user.getId())
                        .set(User::getAvatarUrl, avatarUrl)
                        .set(User::getLastLoginDate, new Date()));
        if (!updated) return RGenerator.resCustom(-5, "保存失败");
        return RGenerator.resSuccess("上传成功", avatarUrl);
    }

    /**
     * 加载头像昵称（身份取自 JWT）
     *
     * @return data = User
     */
    @GetMapping("/getUserInfo")
    public ResEntity<User> getUserInfo() {
        val openid = AuthContext.getOpenid();
        val user = wxService.getUser(openid);
        if (user != null) {
            return RGenerator.resSuccess(user);
        }
        return RGenerator.resCustom(-1, "获取失败,请重试");
    }
}
