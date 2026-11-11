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
import java.util.function.LongSupplier;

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

    /** 设置项的动作取值（与 CueController 的执行语义一一对应） */
    private static final String MODE_PAUSE = "pause";
    private static final String MODE_STOP = "stop";
    private static final String MODE_RESOURCE = "resource";
    private static final String MODE_RESTORE = "restore";
    /** 旧背景动作里的「恢复为配置背景」——新模型里等同 stop */
    private static final String MODE_RESET = "reset";

    /** 配置自检只跑一次（挂在这里而非启动事件：本方法必然被调用，不依赖时序） */
    private final AtomicBoolean checked = new AtomicBoolean(false);

    /**
     * 小程序互动页配置：以 {@code PublicConfigDto.Mini} 的字段默认值为底，
     * 只把「真的填了值」的 yaml / 覆盖值盖上去。
     *
     * <p><b>为什么要逐个判空、而不是整体 new：</b>这批字段的语义里「空串」表示
     * 「沿用小程序内置的那份」，如果无脑 setter 传空串，管理台一保存（哪怕没碰
     * 小程序那一栏）就会把全部文案冲成空白 —— 小程序端虽然也有兜底，但两边
     * 不一致时最难查。这里统一在服务端收口，小程序永远拿到非空文案。
     *
     * @return 可直接下发的 mini 分组
     */
    private PublicConfigDto.Mini miniConfig() {
        val mini = new PublicConfigDto.Mini();
        val act = siteConfigProp.getMini() == null ? null : siteConfigProp.getMini().getActivity();
        val bul = siteConfigProp.getMini() == null ? null : siteConfigProp.getMini().getBullet();
        if (act != null) {
            if (StringUtils.isNotBlank(act.getTitle())) mini.getActivity().setTitle(act.getTitle());
            if (StringUtils.isNotBlank(act.getJoinText())) mini.getActivity().setJoinText(act.getJoinText());
            if (StringUtils.isNotBlank(act.getJoinedText())) mini.getActivity().setJoinedText(act.getJoinedText());
            if (StringUtils.isNotBlank(act.getWinText())) mini.getActivity().setWinText(act.getWinText());
            if (StringUtils.isNotBlank(act.getLoseText())) mini.getActivity().setLoseText(act.getLoseText());
            if (StringUtils.isNotBlank(act.getOkText())) mini.getActivity().setOkText(act.getOkText());
            if (StringUtils.isNotBlank(act.getMissedText())) mini.getActivity().setMissedText(act.getMissedText());
            if (StringUtils.isNotBlank(act.getAccent())) mini.getActivity().setAccent(act.getAccent());
            // bgImage 空串是有意义的（= 用小程序内置背景），所以不做非空过滤，只把 null 归一成空串
            mini.getActivity().setBgImage(StringUtils.defaultString(act.getBgImage()));
            mini.getActivity().setShowPrizeList(act.isShowPrizeList());
        }
        if (bul != null) {
            if (StringUtils.isNotBlank(bul.getPlaceholder())) mini.getBullet().setPlaceholder(bul.getPlaceholder());
            if (StringUtils.isNotBlank(bul.getSendText())) mini.getBullet().setSendText(bul.getSendText());
            if (StringUtils.isNotBlank(bul.getEmptyText())) mini.getBullet().setEmptyText(bul.getEmptyText());
            if (StringUtils.isNotBlank(bul.getOffText())) mini.getBullet().setOffText(bul.getOffText());
            if (StringUtils.isNotBlank(bul.getAccent())) mini.getBullet().setAccent(bul.getAccent());
            mini.getBullet().setShowSwiper(bul.isShowSwiper());
        }
        val shake = siteConfigProp.getMini() == null ? null : siteConfigProp.getMini().getShake();
        if (shake != null) {
            if (StringUtils.isNotBlank(shake.getTitle())) mini.getShake().setTitle(shake.getTitle());
            if (StringUtils.isNotBlank(shake.getTipText())) mini.getShake().setTipText(shake.getTipText());
            if (StringUtils.isNotBlank(shake.getAccent())) mini.getShake().setAccent(shake.getAccent());
            // durationSec 只有 > 0 才覆盖：配置里漏填（0）时沿用 DTO 默认的 30 秒，
            // 否则小程序倒计时会一开局就是 0
            if (shake.getDurationSec() > 0) mini.getShake().setDurationSec(shake.getDurationSec());
        }
        return mini;
    }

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
                        .setProvider(site.getMap().getProvider())
                        .setAk(site.getMap().getAk())
                        .setAmapKey(site.getMap().getAmapKey())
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
                        .setSendBullet(site.getFeatures().isSendBullet())
                        .setShakeGame(site.getFeatures().isShakeGame())
                        .setQuizGame(site.getFeatures().isQuizGame())
                        .setCatchGame(site.getFeatures().isCatchGame())
                        .setVoteGame(site.getFeatures().isVoteGame()))
                .setMini(miniConfig())
                .setInvite(new PublicConfigDto.Invite())
                .setScreen(new PublicConfigDto.Screen()
                        .setTemplate(site.getScreen().getTemplate())
                        .setEffect(site.getScreen().getEffect())
                        .setIntervalSeconds(site.getScreen().getIntervalSeconds())
                        .setTransitionMs(site.getScreen().getTransitionMs())
                        .setFit(site.getScreen().getFit())
                        .setMask(site.getScreen().getMask())
                        .setMaskOpacity(site.getScreen().getMaskOpacity())
                        .setMaskColor(site.getScreen().getMaskColor())
                        .setBackground(site.getScreen().getBackground())
                        .setBackgroundColor(site.getScreen().getBackgroundColor())
                        .setMusicUrl(site.getScreen().getMusicUrl())
                        .setMusicName(site.getScreen().getMusicName())
                        .setMusicEnabled(site.getScreen().isMusicEnabled())
                        .setMusicVolume(site.getScreen().getMusicVolume())
                        .setMusicMode(site.getScreen().getMusicMode())
                        .setMasterMute(site.getScreen().isMasterMute())
                        .setMusicMute(site.getScreen().isMusicMute())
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
                                .setRestore(site.getCue().getCeremony().isRestore())
                                // 旧字段一并发下去：migrateCueChannels() 要把它们搬进 channels，
                                // 这样「yaml 里配过 / 老覆盖值里配过」的仪式设置不会在升级后悄悄失效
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
        migrateCueChannels(merged.getCue());
        if (checked.compareAndSet(false, true)) {
            warnMissingConfig(merged);
        }
        return merged;
    }

    /** {@link #effectiveWithin1s()} 的缓存时长（毫秒）。包内可见：单测要按它推进注入的时钟 */
    static final long EFFECTIVE_TTL_MS = 1000L;

    /** 生效配置的短缓存（见 {@link #effectiveWithin1s()}） */
    private volatile PublicConfigDto cachedEffective;
    private volatile long cachedEffectiveAt;

    /** 可注入的时钟（单测用，避免为了验证过期而 sleep） */
    private LongSupplier clock = System::currentTimeMillis;

    /** 单测替换时钟 */
    public void setClock(LongSupplier clock) {
        this.clock = clock == null ? System::currentTimeMillis : clock;
    }

    /**
     * 生效配置的 1 秒缓存（yaml 默认值 + 管理台覆盖值 + 服务端派生值都已合并）。
     *
     * <p><b>为什么「按配置拦截请求」的代码必须走这里，而不能读 {@code siteConfigProp}：</b>
     * 管理台存的覆盖值只会在 {@link #effective()} 里深合并进 DTO，<b>从不回写配置对象</b>。
     * 校验方若直接读配置对象，就会出现「管理台关了摇一摇 → 小程序入口没了 → 服务端照收上报」
     * 这种最难查的半失效：前端看起来一切正常，只有大屏还在被刷。
     *
     * <p><b>为什么要缓存：</b>{@link ShakeService} 每 500ms tick 一次，{@link #effective()}
     * 每次都要读库 + 深合并 + 拼一整份配置 DTO（实测稳态 16~78ms），直接放进去等于持续空转。
     * 开关是人手点的，1 秒的生效延迟没有观感影响。
     *
     * <p>刻意复用 {@link #effective()} 而不是另拼一份：两处各拼一套，以后加字段必然漏一处。
     *
     * <p><b>返回的是缓存里的同一个实例，调用方只读</b>：不要 set 它，
     * 那会把快照改脏（最长 1 秒内所有调用方都读到被改过的值）。
     * 需要新字段就加一个薄访问器（见 {@link #effectiveBlessEffect()}），别再开第二个缓存。
     */
    public PublicConfigDto effectiveWithin1s() {
        val now = clock.getAsLong();
        val cached = cachedEffective;
        if (cached == null || now - cachedEffectiveAt >= EFFECTIVE_TTL_MS) {
            val fresh = effective();
            cachedEffective = fresh;
            cachedEffectiveAt = now;
            return fresh;
        }
        return cached;
    }

    /** 生效的功能开关（只读）。所有「按开关拒收请求」的代码都该读它 */
    public PublicConfigDto.Features effectiveFeatures() {
        return effectiveWithin1s().getFeatures();
    }

    /**
     * 把历史配置迁移进新的「设置项」结构（原地改，既不写库也不改 yaml）。
     *
     * <p>要兼容三代形状，缺一层就会出现「升级后设置悄悄失效」——那比报错难查得多：
     * <ol>
     *   <li>最早：平铺字段（{@code musicId/musicAction/mediaType/imageUrls/videoUrl/background}）；</li>
     *   <li>上一版：{@code channels} 四通道（{@code target + startAction + endAction}）；</li>
     *   <li>现在：{@code channels} 五项（音乐/视频/图片/背景/**公告**），每项 {@code start}/{@code end}，
     *       开始侧可选「选择资源」并带参数（组内循环、公告常驻与时长）。</li>
     * </ol>
     *
     * <p>迁移只在目标为空时填，绝不覆盖用户新配的值；旧的 {@code startAction=apply}（背景「切到所选样式」）
     * 与「选了资源 = 切过去」在新模型里是同一件事（{@code mode=resource}）。
     * 仪式各项的结束档空着时补 {@code restore}，保持「退出仪式即恢复原状」的旧语义与默认。
     */
    private void migrateCueChannels(PublicConfigDto.Cue cue) {
        if (cue == null) return;
        val ceremony = cue.getCeremony();
        if (ceremony != null) {
            val ch = ensureChannels(ceremony.getChannels());
            ceremony.setChannels(ch);
            // 整份配置只要有一项是新的，就认定已经迁移过，不再从旧字段搬
            if (!anyConfigured(ch)) {
                // 五个通道都要迁：只迁其中几个会让「视频 / 图片」的旧设置**静默消失**
                // （实测踩过：老 channels 里 image.target=51 与 video.startAction=pause 被漏掉）
                // 旧：音乐动作（""=不干预 / pause=切入暂停·结束恢复）
                migrateChannel(ch.getMusic(), null, ceremony.getMusicAction(), null, true);
                migrateChannel(ch.getVideo(), null, null, null, true);
                migrateChannel(ch.getImage(), null, null, null, true);
                // 旧：背景样式（有值 = 切入切过去）
                migrateChannel(ch.getBackground(), ceremony.getBackground(), "apply", null, true);
                // 旧：仪式公告（有文本 = 切入推送）
                migrateChannel(ch.getAnnounce(), ceremony.getAnnounce(), "apply", null, true);
            }
        }
        if (cue.getList() == null) return;
        for (PublicConfigDto.Cue.Item item : cue.getList()) {
            if (item == null) continue;
            val ch = ensureChannels(item.getChannels());
            item.setChannels(ch);
            if (anyConfigured(ch)) continue;
            migrateChannel(ch.getMusic(),
                    item.getMusicId() == null ? null : String.valueOf(item.getMusicId()),
                    item.getMusicAction(), null, false);
            migrateChannel(ch.getVideo(), item.getVideoUrl(), item.getVideoAction(), null, false);
            migrateChannel(ch.getImage(),
                    item.getImageUrls() == null || item.getImageUrls().isEmpty()
                            ? null : String.join(",", imageIdsOf(item.getImageUrls())),
                    item.getImageAction(), null, false);
            migrateChannel(ch.getBackground(), item.getBackground(), null, null, false);
            migrateChannel(ch.getAnnounce(), item.getAnnounce(), null, null, false);
        }
    }

    /**
     * 这份配置里是否已经有「新模型」的内容（任一项配了动作或资源）。
     *
     * <p>为什么需要它：迁移只在目标为空时填，而「显式选不干预」与「还没迁移」在 JSON 里
     * 都是空值——库里若残着旧字段，用户明明选了「不干预」却会被旧值顶成「暂停」。
     * 加这道闸后：只要配置里出现过任何新内容，就整体认定「已迁移」，旧字段一律不再参与。
     */
    private static boolean anyConfigured(PublicConfigDto.Cue.Channels channels) {
        for (val channel : List.of(channels.getMusic(), channels.getVideo(), channels.getImage(),
                channels.getBackground(), channels.getAnnounce())) {
            if (channel == null) continue;
            if (channel.getStart() != null
                    && (!isBlank(channel.getStart().getMode())
                        || !channel.getStart().getTargets().isEmpty())) {
                return true;
            }
            if (channel.getEnd() != null && !isBlank(channel.getEnd().getMode())) return true;
        }
        return false;
    }

    /**
     * 把单个通道的历史字段搬进 {@code start}/{@code end}。
     *
     * @param legacyTarget      旧资源（{@code target} 或更早的平铺字段），可为空
     * @param legacyStartAction 旧开始动作（{@code pause/stop/apply/空}），可为空
     * @param legacyEndAction   旧结束动作，可为空（当前历史里只在 channels 形状下出现过）
     * @param ceremony          true = 仪式（结束档空着时默认补 {@code restore}）
     */
    private static void migrateChannel(PublicConfigDto.Cue.Channel channel, String legacyTarget,
                                       String legacyStartAction, String legacyEndAction, boolean ceremony) {
        if (channel == null) return;
        val start = channel.getStart() == null ? new PublicConfigDto.Cue.Start() : channel.getStart();
        val end = channel.getEnd() == null ? new PublicConfigDto.Cue.Start() : channel.getEnd();
        channel.setStart(start).setEnd(end);
        if (start.getTargets() == null) start.setTargets(new ArrayList<>());
        if (end.getTargets() == null) end.setTargets(new ArrayList<>());

        val target = firstNonBlank(legacyTarget, channel.getTarget());
        val startAction = firstNonBlank(legacyStartAction, channel.getStartAction());
        val endAction = firstNonBlank(legacyEndAction, channel.getEndAction());

        if (isBlank(start.getMode())) {
            if (MODE_PAUSE.equals(startAction)) {
                start.setMode(MODE_PAUSE);
            } else if (MODE_STOP.equals(startAction)) {
                start.setMode(MODE_STOP);
            } else if (StringUtils.isNotBlank(target)) {
                // 「选了资源」与「切到所选样式」在新模型里是同一件事
                start.setMode(MODE_RESOURCE);
                if (start.getTargets().isEmpty()) start.setTargets(splitTargets(target));
            }
        }
        if (isBlank(end.getMode())) {
            if (MODE_PAUSE.equals(endAction)) {
                end.setMode(MODE_PAUSE);
            } else if (MODE_STOP.equals(endAction) || MODE_RESET.equals(endAction)) {
                // 旧背景的 reset（恢复配置背景）= 新模型的 stop
                end.setMode(MODE_STOP);
            } else if (ceremony) {
                // 仪式默认「恢复仪式前」——退出仪式就回到进来之前的样子
                end.setMode(MODE_RESTORE);
            }
        }
    }

    /** 资源标识可能是逗号分隔（图片 id 列表），统一拆成列表 */
    private static List<String> splitTargets(String raw) {
        val out = new ArrayList<String>();
        for (String part : raw.split(",")) {
            val trimmed = part.trim();
            if (StringUtils.isNotBlank(trimmed)) out.add(trimmed);
        }
        return out;
    }

    private static String firstNonBlank(String a, String b) {
        if (StringUtils.isNotBlank(a)) return a.trim();
        return StringUtils.isNotBlank(b) ? b.trim() : "";
    }

    /** {@code channels} 兜底非空（老配置里这个字段压根不存在） */
    private static PublicConfigDto.Cue.Channels ensureChannels(PublicConfigDto.Cue.Channels channels) {
        val ch = channels == null ? new PublicConfigDto.Cue.Channels() : channels;
        if (ch.getMusic() == null) ch.setMusic(new PublicConfigDto.Cue.Channel());
        if (ch.getVideo() == null) ch.setVideo(new PublicConfigDto.Cue.Channel());
        if (ch.getImage() == null) ch.setImage(new PublicConfigDto.Cue.Channel());
        if (ch.getBackground() == null) ch.setBackground(new PublicConfigDto.Cue.Channel());
        if (ch.getAnnounce() == null) ch.setAnnounce(new PublicConfigDto.Cue.Channel());
        return ch;
    }

    /** 从 {@code /image/raw/53} 这类地址里取出图片 id（取不出来就跳过该条） */
    private static List<String> imageIdsOf(List<String> urls) {
        val ids = new ArrayList<String>();
        for (String url : urls) {
            if (StringUtils.isBlank(url)) continue;
            val trimmed = url.trim();
            val cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf(':'));
            val tail = cut >= 0 ? trimmed.substring(cut + 1) : trimmed;
            if (StringUtils.isNumeric(tail)) ids.add(tail);
        }
        return ids;
    }

    private static boolean isBlank(String value) {
        return StringUtils.isBlank(value);
    }

    /** 仅解析 share 段（yaml 默认 + 覆盖值合并），供 /wxconfig/getH5Config 合并使用 */
    public PublicConfigDto.Share effectiveShare() {
        return effective().getShare();
    }

    /**
     * 仅解析 invite 段（yaml 默认 + 覆盖值合并），供 RSVP 开关等服务端判断使用。
     *
     * <p>读不到一律回默认实例：配置坏了不该让宾客的回执表单凭空消失
     * （默认 {@code rsvpEnabled=true}，与前端不渲染入口的降级方向一致）。
     */
    public PublicConfigDto.Invite effectiveInvite() {
        val config = effective();
        if (config == null || config.getInvite() == null) return new PublicConfigDto.Invite();
        return config.getInvite();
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
        // 按当前服务商报缺的那一项：报成另一家的 key 会让人去填一个根本用不到的值
        if ("amap".equalsIgnoreCase(config.getMap().getProvider())) {
            if (StringUtils.isBlank(config.getMap().getAmapKey())) {
                warnings.add("地图用的是高德，但高德 Key 未设置 —— 地图不会加载");
            }
        } else if (StringUtils.isBlank(config.getMap().getAk())) {
            warnings.add("SITE_MAP_BAIDU_AK 未设置（或管理台里被清空）—— 地图不会加载");
        }
        if (config.getMap().getLongitude() == 0 && config.getMap().getLatitude() == 0) {
            warnings.add("地图坐标还是 0 —— 可在管理台「邀请函 → 婚礼地点」里直接选点");
        }
        if (StringUtils.isBlank(config.getBrand().getTitle())) {
            warnings.add("SITE_BRAND_TITLE 未设置 —— 邀请函标题等文案会是空的");
        }
        // 小程序与公众号分开报：合在一起会让「只配了小程序」的情况被说成
        // 「小程序登录不可用」—— 实际登录是好的，缺的只是分享（前科的误导来源）。
        if (!isMiniProgramConfigured()) {
            warnings.add("小程序 appid / secret 未配置 —— 小程序登录不可用（其余功能正常）");
        }
        if (!isPublicProgramConfigured()) {
            warnings.add("公众号 appid / secret 未配置 —— 分享相关能力不可用（不影响小程序登录）");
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
        return isMiniProgramConfigured() && isPublicProgramConfigured();
    }

    /**
     * 只判**小程序**的 appId / appSecret 是否配了真值。
     *
     * <p>为什么不能直接用 {@link #isWechatConfigured()}：那个要求小程序与公众号
     * 四件套齐全，而「小程序登录」（{@code /wx/silentLogin}）实际只用到小程序这两项。
     * 用四件套判定会在「只配了小程序、没配公众号」时误报成未配置 —— 明明能登录，
     * 却提示用户去配密钥，属于把人往沟里带。
     */
    public boolean isMiniProgramConfigured() {
        val wechat = tokenProp == null ? null : tokenProp.getWechat();
        return wechat != null
                && wechat.getMiniProgram() != null
                && isRealSecret(wechat.getMiniProgram().appId)
                && isRealSecret(wechat.getMiniProgram().appSecret);
    }

    /**
     * 只判**公众号**的 appId / appSecret 是否配了真值（分享 / accessToken 用）。
     *
     * <p>与小程序那套分开判：两者用途不同，混在一起报告会让「只配了小程序」的
     * 情况被说成「小程序登录不可用」—— 实际登录是好的，缺的只是分享。
     */
    public boolean isPublicProgramConfigured() {
        val wechat = tokenProp == null ? null : tokenProp.getWechat();
        return wechat != null
                && wechat.getPublicProgram() != null
                && isRealSecret(wechat.getPublicProgram().appId)
                && isRealSecret(wechat.getPublicProgram().appSecret);
    }

    /**
     * 真假密钥判定：**占位值不算「已配置」**。
     *
     * <p>存在的理由：占位值是非空串，`isNotBlank` 一路放行 ⇒ 启动自检不报、
     * `wechatEnabled` 还被置成 true，而直到真去登录时才由微信回
     * `errcode 40013 invalid appid`。小程序侧看到的现象只是
     * 「静默登录失败，请重试」，**从现象完全看不出是配置问题**（前科：`test-mini-appid`）。
     *
     * <p>只做保守匹配 —— 真实 appid（`wx` 开头 18 位）与 secret（32 位）都不会命中。
     */
    public static boolean isRealSecret(String value) {
        if (StringUtils.isBlank(value)) return false;
        val v = value.trim().toLowerCase();
        // 全 x / 全横线这类明显的模板填充
        if (v.chars().allMatch(c -> c == 'x' || c == '-' || c == '_')) return false;
        return !(v.startsWith("test-")
                || v.startsWith("xxx")
                || v.contains("change-me")
                || v.contains("change_me")
                || v.contains("your-")
                || v.contains("your_")
                || v.contains("placeholder"));
    }
}
