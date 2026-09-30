package vip.maosi.weddingServer.controller;

import jakarta.validation.constraints.NotNull;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.domain.Image;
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

    @GetMapping("/deleteImage")
    public ResEntity<Image> deleteImage(@RequestParam Integer id) {
        val remove = imageService.removeById(id);
        if (remove) return RGenerator.resSuccess();
        else return RGenerator.resCustom(-2,"删除失败");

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
