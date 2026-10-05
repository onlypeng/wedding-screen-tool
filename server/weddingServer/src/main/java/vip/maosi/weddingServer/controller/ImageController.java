package vip.maosi.weddingServer.controller;

import jakarta.validation.constraints.NotNull;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.dto.ImageMetaDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.io.IOException;
import java.util.List;

@Validated
@RestController
@RequestMapping("/image")
public class ImageController {
    @Autowired
    ImageService imageService;
    @Autowired
    SessionManagerUtils sessionManagerUtils;

    @PostMapping("/upload")
    public ResEntity<String> uploadImage(@RequestParam("file") @NotNull(message = "图片不能为空") MultipartFile file) throws IOException {
        if (!file.isEmpty()) {
            val saveImage = imageService.saveImage(file);
            if (saveImage) return RGenerator.resSuccess("上传成功");
        }
        return RGenerator.resCustom(-1, "上传失败");
    }

    @GetMapping("/{id}")
    public ResEntity<Image> getImage(@PathVariable Integer id) {
        Image image = imageService.getImage(id);
        return RGenerator.resSuccess(image);
    }

    /**
     * 图片原始字节直链（docs/06 §4.6 #44，公开读，白名单 {@code ^/image/raw/\d+$}）。
     *
     * <p>供大屏 / 管理台 {@code <img>} 直连，替代 Base64 整包；图片不可变，
     * 可以激进缓存。{@code Content-Type} 按入库时的 {@code file_type}。
     */
    @GetMapping("/raw/{id}")
    public ResponseEntity<byte[]> raw(@PathVariable Integer id) {
        Image image = imageService.getImage(id);
        if (image == null || image.getFileData() == null) return ResponseEntity.notFound().build();
        val headers = new org.springframework.http.HttpHeaders();
        try {
            headers.setContentType(org.springframework.http.MediaType.parseMediaType(
                    org.apache.commons.lang3.StringUtils.defaultIfBlank(image.getFileType(),
                            "application/octet-stream")));
        } catch (Exception ignored) {
            // 浏览器上传时给了个解析不了的 MIME，兜底二进制流
            headers.setContentType(org.springframework.http.MediaType.APPLICATION_OCTET_STREAM);
        }
        headers.setCacheControl(org.springframework.http.CacheControl.maxAge(
                java.time.Duration.ofDays(1)).cachePublic().getHeaderValue());
        return new ResponseEntity<>(image.getFileData(), headers, org.springframework.http.HttpStatus.OK);
    }

    /**
     * 图片缩略图直链（公开读，白名单 {@code /image/thumb/**}）—— <b>列表页专用</b>。
     *
     * <p>控制台的三联缩略 / 照片列表、媒体库的图片格子都只有一两百像素，直连原图会让
     * 「25 张照片、含一张 21 MB 的 PNG」的列表迟迟出不来，个别格子还会一直空着。
     * 大屏全屏轮播与「本机预览」仍然走 {@link #raw(Integer)} 看原图。
     *
     * <p>生成失败（图片不存在、或浏览器解不了的格式如 HEIC）时<b>退回原图</b>：
     * 宁可慢一点，也不给一个裂图。
     *
     * @param w 期望最长边像素（服务端会夹到 64–1280）
     */
    @GetMapping("/thumb/{id}")
    public ResponseEntity<byte[]> thumb(@PathVariable Integer id,
                                        @RequestParam(value = "w", required = false, defaultValue = "480") Integer w) {
        val bytes = imageService.thumbBytes(id, w == null ? 480 : w);
        if (bytes == null) return raw(id);
        val headers = new org.springframework.http.HttpHeaders();
        headers.setContentType(org.springframework.http.MediaType.IMAGE_JPEG);
        headers.setCacheControl(org.springframework.http.CacheControl.maxAge(
                java.time.Duration.ofDays(7)).cachePublic().getHeaderValue());
        return new ResponseEntity<>(bytes, headers, org.springframework.http.HttpStatus.OK);
    }

    @GetMapping("/deleteImage")
    public ResEntity<Image> deleteImage(@RequestParam Integer id) {        val remove = imageService.removeById(id);
        if (remove) return RGenerator.resSuccess();
        else return RGenerator.resCustom(-2,"删除失败");

    }

    /**
     * 照片墙元信息列表（docs/06 §4.6，公开读，白名单 {@code /image/screen-list}）。
     *
     * <p>与 {@code /image/list} 的差异只有一条：<b>不带 {@code file_data}</b>。
     * 整包接口把每张图的二进制序列化成 Base64 一起回给大屏（现场 25 张实测 62 MB），
     * 新开一块屏要先吃完这 62 MB 才出第一张图——「大屏同步很慢」的根因就在这里；
     * 而且图片随后还要按 {@code /image/raw/{id}} 再取一遍，同一批字节传两趟。
     * 本接口只回几 KB 元信息，图片走可缓存直链，新屏秒级对齐。
     *
     * <p>{@code /image/list} 原样保留（旧大屏 / 其它消费方不受影响）。
     */
    @GetMapping("/screen-list")
    public ResEntity<List<ImageMetaDto>> screenList() {
        return RGenerator.resSuccess(imageService.screenListMeta());
    }

    @GetMapping("/list")
    public ResEntity<List<Image>> list() {
        val list = imageService.getImages();
        return RGenerator.resSuccess(list);
    }

    @GetMapping("/sendImgsToDisplay")
    public ResEntity<String> sendImgsToDisplay() {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片",
                null,
                DefinedCode.UPDATE_IMG);
        if (pair.getLeft() == 0)
            return RGenerator.resSuccess("通知成功");
        return RGenerator.resCustom(pair.getLeft(), pair.getRight());
    }
}
