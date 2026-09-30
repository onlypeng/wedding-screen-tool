package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.TokenProp;
import vip.maosi.weddingServer.util.JsonUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 组装「最终下发给前端的那份公开配置」（移植自主仓库，取值顺序一致）：
 * yaml 默认值 → 管理台覆盖值 → 服务端派生值（passwordRequired / wechatEnabled）。
 *
 * <p>{@code GET /config/public} 与 {@code GET /admin/api/setting/public} 两个入口
 * 共用本服务，保证「管理台显示的和前端实际用的」不会漂移。
 *
 * @author Alex（工程师，移植）
 */
@Slf4j
@Service
public class SitePublicConfigService {

    @Autowired
    SiteConfigProp siteConfigProp;
    @Autowired
    TokenProp tokenProp;
    @Autowired
    SiteSettingService siteSettingService;
    /** 环节音乐地址按 musicId 现解析（派生、不入库），需要读曲库元信息 */
    @Autowired
    MediaService mediaService;

    /** 配置自检只跑一次（挂在这里而非启动事件：本方法必然被调用，不依赖时序） */
    private final AtomicBoolean checked = new AtomicBoolean(false);

    /** 当前生效的公开配置 */
    public PublicConfigDto effective() {
        val site = siteConfigProp;
        val dto = new PublicConfigDto()
                .setActivityCode(site.getActivityCode())
                .setBrand(new PublicConfigDto.Brand()
                        .setGroom(site.getBrand().getGroom())
                        .setBride(site.getBrand().getBride())
                        .setWeddingDate(site.getBrand().getWeddingDate())
                        .setDateShort(site.getBrand().getDateShort())
                        .setPlace(site.getBrand().getPlace())
                        .setAddress(site.getBrand().getAddress())
                        .setContact(site.getBrand().getContact())
                        .setTitle(site.getBrand().getTitle()))
                .setMap(new PublicConfigDto.MapConfig()
                        .setAk(site.getMap().getAk())
                        .setLongitude(site.getMap().getLongitude())
                        .setLatitude(site.getMap().getLatitude())
                        .setZoom(site.getMap().getZoom())
                        .setPlaceName(site.getMap().getPlaceName()))
                .setShare(new PublicConfigDto.Share()
                        .setLink(site.getShare().getLink())
                        .setTitle(site.getShare().getTitle())
                        .setDesc(site.getShare().getDesc())
                        .setImageUrl(site.getShare().getImageUrl()))
                .setFeatures(new PublicConfigDto.Features()
                        .setSendBullet(site.getFeatures().isSendBullet()))
                .setInvite(new PublicConfigDto.Invite())
                .setScreen(new PublicConfigDto.Screen()
                        .setTemplate(site.getScreen().getTemplate())
                        .setEffect(site.getScreen().getEffect())
                        .setIntervalSeconds(site.getScreen().getIntervalSeconds())
                        .setTransitionMs(site.getScreen().getTransitionMs())
                        .setFit(site.getScreen().getFit())
                        .setBackground(site.getScreen().getBackground())
                        .setBackgroundColor(site.getScreen().getBackgroundColor())
                        .setMusicUrl(site.getScreen().getMusicUrl())
                        .setMusicName(site.getScreen().getMusicName())
                        .setMusicEnabled(site.getScreen().isMusicEnabled())
                        .setMusicVolume(site.getScreen().getMusicVolume())
                        .setMusicMode(site.getScreen().getMusicMode())
                        .setMasterMute(site.getScreen().isMasterMute())
                        .setMusicPlaylist(toTracks(site.getScreen().getMusicPlaylist()))
                        .setVideoVolume(site.getScreen().getVideoVolume())
                        .setVideoMode(site.getScreen().getVideoMode())
                        .setVideoLoopMode(site.getScreen().getVideoLoopMode())
                        .setVideoAutoPause(site.getScreen().isVideoAutoPause())
                        .setVideoPhotoYield(site.getScreen().isVideoPhotoYield())
                        .setVideoPauseRestore(site.getScreen().isVideoPauseRestore())
                        .setVideoPhotoPauseRestore(site.getScreen().isVideoPhotoPauseRestore())
                        .setVideoPauseEffect(site.getScreen().isVideoPauseEffect())
                        .setAnnouncePosition(site.getScreen().getAnnouncePosition()))
                .setCue(new PublicConfigDto.Cue()
                        .setCeremony(new PublicConfigDto.Cue.Ceremony()
                                .setAnnounce(site.getCue().getCeremony().getAnnounce())
                                .setSilenceBullet(site.getCue().getCeremony().isSilenceBullet())
                                .setMusicAction(site.getCue().getCeremony().getMusicAction())
                                .setBackground(site.getCue().getCeremony().getBackground())))
                .setWechatEnabled(isWechatConfigured());

        val merged = siteSettingService.mergeInto(dto);
        // 「大屏是否需要密码」是服务端派生值，必须在合并之后回填——
        // 不能放进覆盖值里让管理台随手改，它是 screenPassword() 的影子。
        merged.getScreen().setPasswordRequired(StringUtils.isNotBlank(screenPassword()));
        // 旧值兼容（Q6）：musicMode 的 loop / order 在拼装层归一为 sequence，
        // 同样必须在合并之后做——否则覆盖值里的旧值会盖掉归一结果。不写库、不改 yaml。
        merged.getScreen().setMusicMode(normalizeMusicMode(merged.getScreen().getMusicMode()));
        // 环节音乐地址不入库（媒体删了要跟着失效），每次下发时按 musicId 现解析（docs/08 §4.4）
        resolveCueMedia(merged.getCue());
        if (checked.compareAndSet(false, true)) {
            warnMissingConfig(merged);
        }
        return merged;
    }

    /**
     * 按环节绑定的 {@code musicId} 解析出可直接播放的地址与曲名（docs/08 §4.4）。
     *
     * <p>{@code musicUrl}/{@code musicName} 是<b>派生字段</b>：媒体被删后旧地址必然失效，
     * 只有每次下发时按 id 现解析才永远指向当前曲库。因此它们不进 {@code site_setting}
     * 覆盖值（{@code cue/save} 保存前会剔除，见 {@code CueController}）。
     *
     * <p>默认空 list：不在此处塞默认环节清单——「零配置」基线就是空清单，由管理台
     * 「编辑环节」写入（docs/08 §4.3），避免覆盖用户数据。渲染端对空清单自行兜底。
     *
     * <p>{@code mediaService} 缺失（standalone 单测直接 new 本服务、只注入部分协作者）
     * 时按「无曲库」处理：空清单直接返回，非空清单则解析为空地址，不抛异常。
     */
    private void resolveCueMedia(PublicConfigDto.Cue cue) {
        if (cue == null || cue.getList() == null || cue.getList().isEmpty()) return;
        if (mediaService == null) return;
        for (PublicConfigDto.Cue.Item item : cue.getList()) {
            if (item == null) continue;
            if (item.getMusicId() == null) {
                item.setMusicUrl("");
                item.setMusicName("");
                continue;
            }
            val media = mediaService.getById(item.getMusicId());
            if (media == null) {
                // 媒体已被删除：留空，大屏跳过切歌（不误播旧的失效地址）
                item.setMusicUrl("");
                item.setMusicName("");
                continue;
            }
            val meta = mediaService.toMeta(media);
            item.setMusicUrl(meta.getUrl());
            item.setMusicName(meta.getName());
        }
    }

    /** 仅解析 share 段（yaml 默认 + 覆盖值合并），供 /wxconfig/getH5Config 合并使用 */
    public PublicConfigDto.Share effectiveShare() {
        return effective().getShare();
    }

    /**
     * 音乐播放模式归一（Q6 旧值兼容）。
     *
     * <p>历史配置/front-end 用 {@code loop} / {@code order} 表达「按序循环」，
     * 新的四态枚举里等价物是 {@code sequence}。这里在读取拼装层归一，
     * <b>不写库、不改 yaml</b>——旧值于是一进一出就被抹平。未知值一律回落
     * {@code sequence}（安全默认，避免大屏四态识别错）。
     */
    private static String normalizeMusicMode(String mode) {
        if (mode == null) return "sequence";
        return switch (mode.trim().toLowerCase(java.util.Locale.ROOT)) {
            case "single" -> "single";
            case "random" -> "random";
            case "once" -> "once";
            // loop / order / sequence 及一切未知值 → sequence
            default -> "sequence";
        };
    }

    /** yaml 的 Track 列表 → 下发 DTO 的 Track 列表（null 安全） */
    private static List<PublicConfigDto.Screen.Track> toTracks(
            List<SiteConfigProp.Screen.Track> source) {
        val out = new ArrayList<PublicConfigDto.Screen.Track>();
        if (source == null) return out;
        for (SiteConfigProp.Screen.Track track : source) {
            if (track == null) continue;
            out.add(new PublicConfigDto.Screen.Track()
                    .setId(track.getId())
                    .setUrl(track.getUrl())
                    .setName(track.getName()));
        }
        return out;
    }

    /**
     * 当前生效的大屏访问密码（yaml 默认值 → 管理台覆盖值），可能为 null / 空串。
     *
     * <p>密码不放进 {@link PublicConfigDto.Screen}：那份 DTO 要下发给浏览器，
     * 密码单独走这条取值路径，仅服务端内部使用。覆盖值里允许写空串，
     * 语义是「显式关掉密码」。
     */
    public String screenPassword() {
        val fromYaml = siteConfigProp.getScreen().getPassword();
        val raw = siteSettingService.rawOverride();
        if (raw == null || raw.isBlank()) return fromYaml;
        val node = JsonUtils.readTree(raw);
        if (node == null) return fromYaml;
        val patch = node.path("screen").path("password");
        return patch.isTextual() ? patch.asText() : fromYaml;
    }

    /** 把没配的关键项列进日志（只跑一次） */
    private void warnMissingConfig(PublicConfigDto config) {
        val warnings = new ArrayList<String>();

        if (StringUtils.isBlank(siteConfigProp.getAdmin().getPassword())) {
            warnings.add("SITE_ADMIN_PASSWORD 未设置 —— 管理台将无法登录");
        }
        if (StringUtils.isBlank(config.getMap().getAk())) {
            warnings.add("SITE_MAP_BAIDU_AK 未设置（或管理台里被清空）—— 地图不会加载");
        }
        if (config.getMap().getLongitude() == 0 && config.getMap().getLatitude() == 0) {
            warnings.add("地图坐标还是 0 —— 可在管理台「邀请函 → 婚礼地点」里直接选点");
        }
        if (StringUtils.isBlank(config.getBrand().getTitle())) {
            warnings.add("SITE_BRAND_TITLE 未设置 —— 邀请函标题等文案会是空的");
        }
        if (!isWechatConfigured()) {
            warnings.add("微信 appid / secret 未配置 —— 小程序登录与分享不可用，其余功能正常");
        }

        if (warnings.isEmpty()) {
            log.info("[配置自检] 关键配置齐备");
            return;
        }
        log.warn("[配置自检] 有 {} 项未配置（不影响使用）：", warnings.size());
        for (String warning : warnings) {
            log.warn("[配置自检]   · {}", warning);
        }
    }

    /** 小程序与公众号密钥都配好了才算微信能力可用 */
    public boolean isWechatConfigured() {
        val wechat = tokenProp == null ? null : tokenProp.getWechat();
        if (wechat == null) return false;
        boolean mini = wechat.getMiniProgram() != null
                && StringUtils.isNotBlank(wechat.getMiniProgram().appId)
                && StringUtils.isNotBlank(wechat.getMiniProgram().appSecret);
        boolean pub = wechat.getPublicProgram() != null
                && StringUtils.isNotBlank(wechat.getPublicProgram().appId)
                && StringUtils.isNotBlank(wechat.getPublicProgram().appSecret);
        return mini && pub;
    }
}
