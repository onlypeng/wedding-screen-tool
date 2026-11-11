package vip.maosi.weddingServer.controller;

import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.core.io.FileSystemResource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.maosi.weddingServer.service.AvatarService;

import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

/**
 * 宾客头像直读（公开读，已列入 {@code jwt.white-list}）。
 *
 * <p><b>为什么必须公开：</b>大屏弹幕上的头像与小程序「我的」页都按 {@code user.avatar_url}
 * 直取，而这两个端都没有 USER Token（大屏是自己的口令、小程序取他人头像时也无身份），
 * 与 {@code /image/raw/**} 同一待遇。
 *
 * <p><b>缓存只给 60 秒</b>：换头像时 {@code uid} 不变、URL 也不变（覆盖写同一个文件），
 * 缓存给长了会出现「我明明换了头像，别人看到的还是旧的」。60 秒足够挡住
 * 一屏弹幕里重复头像的重复下载，又不至于让更换明显滞后。
 *
 * @author Alex（工程师）
 */
@RestController
@RequestMapping("/avatar")
public class AvatarController {

    @Autowired
    AvatarService avatarService;

    /**
     * 读取某人的头像字节。
     *
     * @param uid 用户 id（头像文件名）
     * @return 图片字节；没有头像返回 404（前端按无头像占位渲染）
     */
    @GetMapping("/raw/{uid}")
    public ResponseEntity<?> raw(@PathVariable Integer uid) {
        val file = avatarService.diskFileOf(uid);
        if (file == null) return ResponseEntity.notFound().build();

        val headers = new HttpHeaders();
        headers.setContentType(resolveType(uid));
        headers.setCacheControl(CacheControl.maxAge(60, TimeUnit.SECONDS).cachePublic().getHeaderValue());
        return new ResponseEntity<>(new FileSystemResource(file.toFile()), headers, HttpStatus.OK);
    }

    /**
     * Content-Type 解析：以上传时记录的为准，解析不出来（异常字符）兜底 jpeg。
     *
     * <p>不直接 {@code parseMediaType} 裸调：它遇非法串会抛
     * {@code InvalidMediaTypeException} —— 一条脏数据就把「取头像」打成 500，
     * 而头像挂了的表现只是「某几个人的头像裂了」，不值得为此整页失败。
     */
    private MediaType resolveType(Integer uid) {
        try {
            return MediaType.parseMediaType(avatarService.contentTypeOf(uid));
        } catch (Exception e) {
            return MediaType.IMAGE_JPEG;
        }
    }
}
