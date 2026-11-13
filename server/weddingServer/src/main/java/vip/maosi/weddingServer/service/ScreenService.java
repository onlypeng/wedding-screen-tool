package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.databind.JsonNode;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.dto.ScreenSnapshotDto;
import vip.maosi.weddingServer.dto.ScreenStatusDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.SiteRuntimeState;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.util.JsonUtils;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ThreadLocalRandom;

/**
 * <b>大屏服务</b>——大屏展示状态的唯一权威来源（架构收口：从「纯广播 + 各屏本地状态」
 * 改为「服务端权威状态 + 各屏纯渲染」）。
 *
 * <h3>为什么要有它</h3>
 * 改造前，服务端只把指令转发出去就不管了（{@code ScreenController} 注释原话「瞬时指令不记状态」），
 * 展示状态散落在每一块屏幕的本地：各自的轮播定时器、各自的 {@code <audio>}。后果有三：
 * <ol>
 *   <li><b>大屏与控制台预览窗天然不同步</b>——两者是同一份页面代码的两个实例，各跑各的计时器，
 *       只要加载时刻差一点、或其中一块经历过一次暂停/跳转，当前张就永久错位；</li>
 *   <li><b>刷新即失真</b>——预览窗（或任何一块屏）刷新/重连后，seek/ctrl/jump/push 这类指令
 *       全部丢失，只能回到 {@code /config/public} 的默认态，而现场可能停在第 5 张、音乐暂停在 62 秒；</li>
 *   <li><b>控制台进度条没有权威源</b>——它读到的是「最后一个上报的屏幕」的原样 JSON，
 *       现场没开大屏就干脆没有进度。</li>
 * </ol>
 *
 * <h3>本类的职责边界</h3>
 * <ul>
 *   <li><b>持有</b>唯一权威动态状态（{@link ScreenSnapshotDto}）；</li>
 *   <li><b>接收</b>后台控制指令并改状态，改完 {@link #publish()} 一份全量快照；
 *       所有屏（现场 + 预览窗）都只是这份快照的渲染器；</li>
 *   <li><b>推进</b>需要随时间变化的量：照片墙自动轮播、以及媒体「播完」切片（{@link #tick()}）。
 *       曲目时长在上传时已入库，所以<b>一块屏都不在线时歌单也能自己走完</b>；</li>
 *   <li><b>吃</b>大屏上行作为<b>传感器</b>（缓冲卡顿纠偏、播完通知），但「谁说了算」永远在服务端。</li>
 * </ul>
 *
 * <p><b>刻意不放进快照的东西</b>：模板 / 动画 / 背景样式与颜色 / 照片间隔 / 歌单 / 音量 /
 * 播放模式 —— 那是<b>配置</b>，仍走 {@code /config/public} 与 code 2 重拉链路，配置链一行未改。
 * 覆盖层字段（弹幕开关 / 公告 / 中奖 / 环节）也不另存一份，而是发布时从
 * {@link SiteRuntimeState} 现取，避免「两处各有一个真相」。
 *
 * <p><b>时间轴约定</b>：媒体进度存的是「定位点 + 定位时刻」而非「当前秒数」，
 * 客户端据此自行推算（暂停态不加），所以既不用每秒推送，断线期间进度也照样走；
 * 上行只用于纠偏。
 *
 * @author Alex（工程师，大屏服务）
 */
@Slf4j
@Service
public class ScreenService {

    /** 音乐 / 视频进度偏差超过这个秒数才用上行覆盖权威值（避免网络抖动来回改） */
    private static final double DRIFT_TOLERANCE_SECONDS = 2.0;

    /** 照片总数缓存时长（毫秒）：避免每 500ms tick 都查一次库 */
    private static final long PHOTO_TOTAL_TTL_MS = 3000L;

    /**
     * 「播完」上报的采纳容差（秒）：客户端可能略早于服务端推算值结束（两者本就在时间轴容差内），
     * 差这么点也认——否则一条真实的上报会被判成无效。
     */
    private static final double END_REPORT_ACCEPT_SECONDS = 2.0;

    /**
     * 时间轴自推进的逾期量（秒）：服务端推算已**超过**片尾这么多，才由自己切片。
     *
     * <p>刻意比「上报采纳容差」更严（要求真的过期），这样<b>有屏在线时永远是屏先报、服务端跟手</b>，
     * 不会出现「服务端比音频早切两秒」把歌尾剪掉；而没屏在线时（只开控制台预览窗）又能自己走完。
     */
    private static final double END_TIMELINE_OVERDUE_SECONDS = 1.5;

    /** 「播完」去重窗口（毫秒）：多块屏会几乎同时上报，窗口内只认第一次（防止连跳两首） */
    private static final long END_DEDUP_MS = 1500L;

    /**
     * 服务端刚切片 / 重播之后的「稳定期」（毫秒）：这段时间内不采纳纠偏上报。
     *
     * <p>屏上此刻还留着**上一个播放头**（它需要一点时间按新快照对齐），信它就等于让服务端
     * 刚做出的决定被一条过期上报推翻——单曲歌单尤其明显：重置 → 被纠回末尾 → 再重置，
     * 每 1.5 秒循环一次（实测，`seq` 一直涨、播放头永远停在时长上）。
     * 比客户端 2 秒的上报节奏略长，才能覆盖到那一条「迟到但已在路上」的上报。
     */
    private static final long DRIFT_SETTLE_MS = 2500L;

    /** 「时长查不到」的负缓存时长（毫秒）：避免未知时长的曲目让 500ms 的 tick 反复打库 */
    private static final long DURATION_MISS_TTL_MS = 30_000L;


    /** 所有状态读写的互斥锁：快照整体替换 / 序列化必须一致，不能边改边发 */
    private final Object lock = new Object();

    private ScreenSnapshotDto snap = new ScreenSnapshotDto();

    private long rev = 0L;

    private long photoTotalCache = -1L;
    private long photoTotalCachedAt = 0L;

    /** 媒体时长缓存（媒体库 id → 秒）：曲目时长在上传时即已入库，查一次即可长期复用 */
    private final java.util.Map<Integer, Double> durationCache = new java.util.concurrent.ConcurrentHashMap<>();

    /** 「查不到时长」的最近一次时刻（媒体库 id → epoch 毫秒）：负缓存，避免 tick 反复打库 */
    private final java.util.Map<Integer, Long> durationMissAt = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * 上一次由<b>服务端</b>让该媒体切片 / 重播（或采纳了客户端的「播完」）的时刻。
     * 两处用它：① 「播完」去重窗口；② 切片之后的纠偏稳定期。
     */
    private long lastMusicEndedAt = 0L;
    private long lastVideoEndedAt = 0L;

    @Autowired(required = false)
    SitePublicConfigService sitePublicConfigService;
    @Autowired(required = false)
    SiteRuntimeState siteRuntimeState;
    @Autowired(required = false)
    SessionManagerUtils sessionManagerUtils;
    @Autowired(required = false)
    ImageService imageService;
    @Autowired(required = false)
    MediaService mediaService;
    @Autowired(required = false)
    ScreenClockService screenClock;
    @Autowired(required = false)
    SiteConfigProp siteConfigProp;

    // ==================================================================
    //  读取
    // ==================================================================

    /**
     * 当前权威快照（只读语义：调用方请勿改动返回对象）。
     *
     * <p>返回的是活对象而非副本，是为了让 {@code /config/screen-state} 这类高频只读出口
     * 零拷贝；写入一律走本类的 apply* / on* 方法。
     */
    public ScreenSnapshotDto snapshot() {
        synchronized (lock) {
            syncOverlayFromRuntime();
            return snap;
        }
    }

    /** 快照的 JSON 串（供 HTTP 出口直接内联，省一次序列化分发） */
    public String snapshotJson() {
        synchronized (lock) {
            syncOverlayFromRuntime();
            return JsonUtils.toJson(snap);
        }
    }

    // ==================================================================
    //  后台指令 → 改权威状态（每个方法都以 publish() 收尾）
    // ==================================================================

    /**
     * 媒体播放头跳转（对应 {@code POST /admin/api/screen/media-seek}）。
     *
     * <p>只拨播放头、<b>不改播放/暂停态</b>——暂停态拖动仍停在暂停，这是现场的既定语义。
     */
    public void onMediaSeek(String type, double current) {
        synchronized (lock) {
            val now = now();
            if ("video".equals(type)) {
                val v = snap.getVideo();
                v.setPosition(current).setPositionedAt(now).setSeq(v.getSeq() + 1);
            } else {
                val m = snap.getMusic();
                m.setPosition(current).setPositionedAt(now).setSeq(m.getSeq() + 1);
            }
        }
        publish();
    }

    /**
     * 背景音乐走带（对应 {@code POST /admin/api/screen/music-ctrl}）。
     *
     * <p>pause/stop 会把「当前推算到的播放头」固化进定位点，避免暂停后再恢复时进度凭空前跳。
     */
    public void onMusicCtrl(String action) {
        synchronized (lock) {
            val m = snap.getMusic();
            switch (action) {
                case "pause" -> {
                    freezePosition(m.isPlaying(), m.getPosition(), m.getPositionedAt(), m::setPosition);
                    m.setPositionedAt(now());
                    m.setPlaying(false);
                    m.setStopped(false);
                    m.setSeq(m.getSeq() + 1);
                }
                case "resume" -> {
                    // 停止态点继续 = 从头再来；暂停态点继续 = 从暂停处续播
                    if (m.isStopped()) {
                        m.setPosition(0);
                        m.setStopped(false);
                    }
                    m.setPositionedAt(now());
                    m.setPlaying(true);
                    m.setSeq(m.getSeq() + 1);
                }
                case "stop" -> {
                    m.setPosition(0).setPositionedAt(now());
                    m.setPlaying(false);
                    m.setStopped(true);
                    m.setSeq(m.getSeq() + 1);
                }
                case "next" -> advanceMusic(1);
                case "prev" -> advanceMusic(-1);
                default -> {
                    // 控制器已做白名单校验，这里兜底不改状态
                }
            }
        }
        publish();
    }

    /**
     * 推送指定音乐（对应 {@code POST /admin/api/screen/music}）。
     *
     * @param url 空串 = 停止推送、歌单从当前下标接回
     */
    public void onMusicPush(String url, String name) {
        synchronized (lock) {
            val m = snap.getMusic();
            // 单曲推送 / 停止推送：清掉上一个环节残留的曲目组，否则 next/prev 会在旧组里走
            m.setCuePlaylist(new ArrayList<>()).setCueLoop(true);
            if (StringUtils.isBlank(url)) {
                m.setPushed(false);
                applyPlaylistTrack(m, m.getPlaylistIndex(), true);
            } else {
                val trimmed = url.trim();
                val idx = indexOfPlaylistUrl(trimmed);
                if (idx >= 0) {
                    /*
                     * ★ 歌单里的曲目 = 「从这一首开始播」，不是「单曲循环」也不是「播完就停」。
                     *
                     * <p>做法就是**把歌单游标挪到它**、`pushed=false`：与用户点「下一首」
                     * 走的是同一条路径，于是播完自然按歌单往下走。原来这里设 `pushed=true`，
                     * 播完会按模式重播同一首，现场看起来就像「点了某首，它自己又来了」。
                     */
                    m.setPushed(false);
                    applyPlaylistTrack(m, idx, true);
                } else {
                    // 不在歌单里（外链 / 曲库里没加入歌单的）：临时插播，播完回歌单继续
                    m.setPushed(true).setUrl(trimmed).setName(StringUtils.trimToEmpty(name));
                    m.setPosition(0).setPositionedAt(now());
                    m.setPlaying(true);
                    m.setStopped(false);
                    // 换曲目必须换时长：否则控制台刻度、以及「播完由服务端判定」都还按上一首算
                    m.setDuration(durationSeconds(m.getUrl()));
                    m.setSeq(m.getSeq() + 1);
                    // 插播曲目没有「下一首」可预热（播完回的是歌单），别让大屏白下
                    m.setNextUrl("");
                }
            }
        }
        publish();
    }

    /**
     * 推送 / 收起视频（对应 {@code POST /admin/api/screen/video}）。
     *
     * @param url 空串 = 收起视频层
     */
    public void onVideo(String url, String mode, String name,
                        boolean loop, boolean muted, boolean pauseMusic) {
        synchronized (lock) {
            val v = snap.getVideo();
            val stop = StringUtils.isBlank(url);
            val targetUrl = stop ? "" : url.trim();
            v.setVisible(!stop)
                    .setUrl(targetUrl)
                    .setName(stop ? "" : StringUtils.trimToEmpty(name))
                    .setMode("window".equals(mode) ? "window" : "full")
                    .setLoop(loop)
                    .setMuted(muted)
                    .setPlaying(!stop)
                    .setPosition(0)
                    .setPositionedAt(now())
                    // 换片子同样必须换时长（与音乐同理）
                    .setDuration(durationSeconds(targetUrl))
                    .setSeq(v.getSeq() + 1);
            if (pauseMusic && !stop) {
                // 视频让位：音乐先固化播放头并暂停。**只记「是我让的位」**——
                // 视频结束/收起时才据此恢复，不去动操作者自己暂停的音乐。
                val m = snap.getMusic();
                freezePosition(m.isPlaying(), m.getPosition(), m.getPositionedAt(), m::setPosition);
                m.setPositionedAt(now());
                if (m.isPlaying()) {
                    m.setYieldedByVideo(true);
                }
                m.setPlaying(false);
                m.setSeq(m.getSeq() + 1);
            }
        }
        publish();
    }

    /** 推送视频走带（对应 {@code POST /admin/api/screen/video-ctrl}） */
    public void onVideoCtrl(String action) {
        synchronized (lock) {
            val v = snap.getVideo();
            switch (action) {
                case "pause" -> {
                    freezePosition(v.isPlaying(), v.getPosition(), v.getPositionedAt(), v::setPosition);
                    v.setPositionedAt(now()).setPlaying(false).setSeq(v.getSeq() + 1);
                }
                case "resume" -> v.setPositionedAt(now()).setPlaying(true).setSeq(v.getSeq() + 1);
                case "stop" -> {
                    // 停止视频走带 = 收起整层（与「暂停」区分：暂停定住画面）
                    v.setVisible(false).setPlaying(false).setPosition(0).setPositionedAt(now());
                    v.setSeq(v.getSeq() + 1);
                }
                default -> {
                    // next/prev 在单视频场景下无非就是从头再来
                    v.setPosition(0).setPositionedAt(now()).setPlaying(true).setSeq(v.getSeq() + 1);
                }
            }
        }
        publish();
    }

    /**
     * 照片墙自动轮播暂停 / 继续（对应 {@code POST /admin/api/screen/photo-ctrl}）。
     *
     * <p>恢复时把「暂停了多久」顺延进 {@code enteredAt}，所以本张的剩余停留时间与暂停前一致——
     * 不会因为暂停期间的时间流逝而立刻跳张。
     */
    public void onPhotoCtrl(String action) {
        synchronized (lock) {
            val p = snap.getPhoto();
            if ("pause".equals(action)) {
                if (!p.isPaused()) {
                    p.setPaused(true).setPausedAt(now());
                }
            } else if ("resume".equals(action)) {
                if (p.isPaused()) {
                    if (p.getPausedAt() > 0) {
                        p.setEnteredAt(p.getEnteredAt() + (now() - p.getPausedAt()));
                    }
                    p.setPaused(false).setPausedAt(0);
                }
            } else if ("hide".equals(action)) {
                // 停止：整层收起（画面清掉，但背景 / 弹幕 / 公告照常）
                p.setHidden(true);
            } else if ("show".equals(action)) {
                // 恢复显示：回到「停住的那一张」，节拍从现在重新起算
                p.setHidden(false).setEnteredAt(now()).setPausedAt(0);
            }
        }
        publish();
    }

    /**
     * 照片墙的集合变了（环节/仪式整墙替换、管理台批量标记）→ 丢掉「张数」缓存。
     *
     * <p>不丢的话，下一次 tick 仍按**旧张数**推进：照片墙要么少轮几张、要么越界收敛到 0，
     * 而且得等 {@code PHOTO_TOTAL_TTL_MS} 到期才自己纠正 —— 现场表现就是「换了照片墙
     * 之后轮播看着不对，过一会儿又自己好了」，最难查的那类。
     */
    public void invalidatePhotoTotal() {
        synchronized (lock) {
            photoTotalCache = -1L;
            photoTotalCachedAt = 0L;
        }
    }

    /** 照片墙手动跳张（对应 {@code POST /admin/api/screen/photo-jump}）；手动跳张不受暂停限制 */
    public void onPhotoJump(int index) {
        synchronized (lock) {
            val p = snap.getPhoto();
            val total = photoTotal();
            p.setTotal(total);
            val next = total > 0
                    ? (int) (((index % total) + total) % total)
                    : Math.max(0, index);
            p.setIndex(next).setEnteredAt(now()).setSeq(p.getSeq() + 1);
            /*
             * 暂停中跳张：把「暂停起点」也一起挪到此刻。
             *
             * <p>否则紧接着的 `resume` 会按 `now - pausedAt` 把**整段暂停时长**顺延进
             * `enteredAt` —— 于是刚跳到的这张要「暂停了多久就再等多久」才翻页。
             * 现场表现是「暂停一会儿 → 手动跳一张 → 点继续 → 轮播不动了」（实测暂停 3 分钟
             * 就卡 3 分钟，控制台一切正常、后端零日志）。
             *
             * <p>语义上也该如此：跳张已经把这一张的停留时间重置为满额，
             * 暂停补偿就没有「剩余时间」可保了。
             */
            if (p.isPaused()) p.setPausedAt(now());
        }
        publish();
    }

    /**
     * 最近一次「清屏」的时刻（epoch 毫秒，0 = 从未清过）。
     *
     * <p>给弹幕回放用：清屏之后凡是早于此刻的弹幕都不该再被回放。
     * 只放内存不落库 —— 婚礼当天后端不重启；重启后清屏记录丢失的代价是「可能回放一段旧弹幕」，
     * 远小于为一个临时运行态加一张表。
     */
    private volatile long lastClearBulletsAt = 0L;

    /** 最近一次清屏时刻（epoch 毫秒），供弹幕回放划定下界 */
    public long getLastClearBulletsAt() {
        return lastClearBulletsAt;
    }

    /** 清空大屏弹幕（对应 {@code POST /admin/api/screen/clear-bullet}）：递增清屏信号 + 记下时刻 */
    public void onClearBullets() {
        synchronized (lock) {
            val o = snap.getOverlay();
            o.setClearSeq(o.getClearSeq() + 1);
            lastClearBulletsAt = System.currentTimeMillis();
        }
        publish();
    }

    /** 环节临时背景覆盖（空串 = 清除覆盖）；由环节台在 start / stop 时调用 */
    public void setCueStyle(String style) {
        synchronized (lock) {
            snap.getOverlay().setCueStyle(style == null ? "" : style.trim());
        }
        publish();
    }

    /** 纯发布：运行态（公告 / 中奖 / 弹幕开关 / 环节）已由别处改完，这里只把新状态播出去 */
    public void publishSnapshot() {
        publish();
    }

    // ==================================================================
    //  大屏上行（传感器，不是权威）：纠偏 + 播完通知
    // ==================================================================

    /**
     * 处理大屏上行（code 17）中的媒体态。
     *
     * <p><b>服务端说了算，上行只做两件事</b>：
     * <ol>
     *   <li><b>播完通知</b>（{@code ended:true}）——下一首放什么由服务端按播放模式决定，
     *       客户端不再自己切片（这正是「统一控制」的关键：两块屏不会各自切到不同的下一首）；</li>
     *   <li><b>卡顿纠偏</b>——推算值与上报值差超过 {@value #DRIFT_TOLERANCE_SECONDS} 秒时，
     *       以实际上报为准重新定位（缓冲卡住的场景），差得小就不动，避免网络抖动来回改。</li>
     * </ol>
     */
    public void onClientReport(JsonNode payload) {
        if (payload == null || payload.isNull()) return;
        var changed = false;
        synchronized (lock) {
            val music = payload.get("music");
            if (music != null && !music.isNull()) {
                changed |= applyMusicReport(music);
            }
            val video = payload.get("video");
            if (video != null && !video.isNull()) {
                val v = snap.getVideo();
                if (!reportMatchesTrack(video, v.getUrl(), v.getSeq())) {
                    // 过期上报（例如某块屏还在放上一段视频）：忽略——否则会把当前视频的
                    // 时长与播放头一起带偏，服务端跟着「以为播完了」而反复收场
                } else if (video.path("ended").asBoolean(false)) {
                    // 「播完」必须幂等：多块屏会几乎同时上报同一次结束，照单全收就会连收两次视频
                    if (endedAccepted(progressOf(v.getPosition(), v.getPositionedAt()), v.getDuration(),
                            lastVideoEndedAt, END_REPORT_ACCEPT_SECONDS)) {
                        // 环节视频组：还有下一段就接着放，否则才收起
                        if (!advanceCueVideo()) closeVideo(v);
                        lastVideoEndedAt = now();
                        changed = true;
                    }
                } else {
                    val vDuration = video.path("duration").asDouble(0);
                    if (vDuration > 0 && Math.abs(vDuration - v.getDuration()) > 0.5) {
                        v.setDuration(vDuration);
                        changed = true;
                    }
                    // 与音乐同理：① 刚被服务端收场的稳定期内不采纳纠偏；
                    // ② 只采纳「自称在播」的上报
                    if (now() - lastVideoEndedAt >= DRIFT_SETTLE_MS
                            && video.path("playing").asBoolean(true)) {
                        changed |= rebaseIfDrifted(v.isPlaying(), video.path("current").asDouble(-1), v);
                    }
                }
            }
            val cache = payload.get("cache");
            if (cache != null && !cache.isNull()) {
                val c = snap.getCache();
                c.setCached(cache.path("cached").asInt(0))
                        .setTotal(cache.path("total").asInt(0))
                        .setCaching(cache.path("caching").asBoolean(false))
                        .setTs(now());
                changed = true;
            }
        }
        if (changed) publish();
    }

    /**
     * 音乐上报：播完 → 服务端切片（幂等）；否则按漂移纠偏。返回是否改动了权威状态。
     *
     * <p>上报只承担两件事：<b>补时长</b>（外链曲目服务端查不到）与<b>卡顿纠偏</b>。
     * 「播完」虽然也由它触发，但即使这条上报永远不到，{@link #tick()} 也会自己切片——
     * 上报只是让切片更跟手。
     */
    private boolean applyMusicReport(JsonNode music) {
        val m = snap.getMusic();
        // 过期上报一律忽略：必须「认领」它说的是哪一首（详见 reportMatchesTrack）。
        // 少了这一道，一块还没切到新推曲子的屏会把当前曲目的时长与播放头一起带偏——
        // 实测过一次：刚推了 3 秒的曲子，快照里 duration 立刻变成上一首的 232.05 秒、
        // 播放头直接跳到片尾，服务端随即「以为播完了」又切回去，来回拉锯。
        if (!reportMatchesTrack(music, m.getUrl(), m.getSeq())) return false;
        // 时长优先信上报（客户端是解码方，比库里的登记值更准）；库里查得到时才由 tick 兜底
        var changed = false;
        val duration = music.path("duration").asDouble(0);
        if (duration > 0 && Math.abs(duration - m.getDuration()) > 0.5) {
            m.setDuration(duration);
            changed = true;
        }
        if (music.path("ended").asBoolean(false)) {
            // 带 url/seq 的是新大屏（认领了当前曲目），不带的是旧大屏 —— 两者的采纳口径不同
            val claimed = StringUtils.isNotBlank(music.path("url").asText("")) || music.hasNonNull("seq");
            return handleMusicEnded(claimed);
        }
        // 刚由服务端切片 / 重播的稳定期内不采纳纠偏：屏上还留着上一个播放头，
        // 信它会把服务端刚做的决定推翻（详见 DRIFT_SETTLE_MS 的说明）。
        if (now() - lastMusicEndedAt < DRIFT_SETTLE_MS) return changed;
        // 纠偏只采纳「自称在播」的上报：自动播被浏览器拦下、标签被冻结、或仍在暂停中的屏，
        // 它只有「我没在放」这一条信息，拿它的播放头覆盖权威值只会把进度往回拽。
        // 缺字段时按「在播」处理，保持对旧大屏的兼容。
        if (!music.path("playing").asBoolean(true)) return changed;
        return rebaseIfDrifted(m.isPlaying(), music.path("current").asDouble(-1), m) || changed;
    }

    /**
     * 处理「音乐播完」（客户端上报路径，幂等）。
     *
     * <p>幂等的理由与视频相同：多块屏会几乎同时上报同一次结束。守卫见 {@link #endedAccepted}。
     *
     * @param claimed 上报是否**认领了当前曲目**（带了 url 或 seq，已由
     *                {@link #reportMatchesTrack} 校验过一致性）。
     *                认领过就不再拿服务端推算的进度去质疑它——<b>客户端才是解码方，
     *                它的 {@code ended} 是事实</b>；而服务端推算值可能落后好几秒
     *                （客户端 seek 后缓冲、标签被节流、网络抖动），
     *                一旦被拒就只能等时间轴兜底，现场听到的就是切歌前那 3~5 秒空白。
     *                旧大屏不带 url/seq，只能退回位置守卫这一道。
     */
    private boolean handleMusicEnded(boolean claimed) {
        val m = snap.getMusic();
        if (claimed) {
            // 多块屏几乎同时上报同一次结束：只认第一次
            if (now() - lastMusicEndedAt < END_DEDUP_MS) return false;
        } else if (!endedAccepted(progressOf(m.getPosition(), m.getPositionedAt()), m.getDuration(),
                lastMusicEndedAt, END_REPORT_ACCEPT_SECONDS)) {
            return false;
        }
        lastMusicEndedAt = now();
        onMusicEnded(m);
        return true;
    }

    /**
     * 「播完」是否采纳（幂等判定）。
     *
     * <p>两道守卫：
     * <ol>
     *   <li><b>去重窗口</b>：{@value #END_DEDUP_MS} 毫秒内只认第一次——多块屏几乎同时上报；
     *       时长未知时这是唯一的守卫，因此不可省略；</li>
     *   <li><b>位置守卫</b>：时长已知时要求服务端推算进度确实已到片尾附近。切片后播放头归零，
     *       所以紧接着的重复上报必然不成立（即便窗口刚好过去也拦得住）。</li>
     * </ol>
     *
     * @param progress      服务端推算的当前进度（秒）
     * @param duration      时长（秒）；{@code <= 0.5} 视为未知
     * @param lastHandledAt 上一次采纳该媒体「播完」的时刻
     * @param tolerance     采纳容差（秒）：<b>上报型</b>传正数（允许客户端略早结束），
     *                      <b>时间轴型</b>传负数（要求已明显逾期，免得把歌尾剪掉）
     */
    private static boolean endedAccepted(double progress, double duration,
                                         long lastHandledAt, double tolerance) {
        if (now() - lastHandledAt < END_DEDUP_MS) return false;
        if (duration <= 0.5) {
            // 时长未知（外链等）：只相信上报——即「只有上报型才采纳」
            return tolerance >= 0;
        }
        return progress >= duration - tolerance;
    }

    /** 「定位点 + 定位时刻」推算出的当前进度（秒）；未起播（定位时刻为 0）时即定位点本身 */
    private static double progressOf(double position, long positionedAt) {
        if (positionedAt <= 0) return position;
        return position + Math.max(0L, now() - positionedAt) / 1000.0;
    }

    /**
     * 上报是否「认领」了当前正在播的那一份媒体——纠偏与播完判定的前置门槛。
     *
     * <p>为什么必须有：屏是<b>异步</b>跟上服务端的。刚推了新曲子 / 新视频时，某块屏
     * （网络慢、后台标签被浏览器节流、甚至只是正在刷新）还在放上一份，它上报的
     * {@code current / duration / ended} 说的都是上一份。照单全收的话，服务端会把
     * <b>当前</b>媒体的时长与播放头改写成上一份的值，接着「以为播完了」再切一次，来回拉锯。
     * 实测过：刚推一首 3 秒的曲子，快照里的 duration 立刻变成上一首的 232.05 秒、
     * 播放头直接跳到片尾。
     *
     * <p>因此客户端上报时带上它渲染的 {@code url} 与 {@code seq}，对不上的即判为过期。
     * <b>两个字段都是可选的</b>：旧大屏不带，照旧采纳（向后兼容是硬要求）。
     *
     * @param currentUrl 权威状态里的当前媒体地址
     * @param currentSeq 权威状态里的当前走带序号
     */
    private static boolean reportMatchesTrack(JsonNode report, String currentUrl, long currentSeq) {
        val url = report.path("url").asText("");
        if (StringUtils.isNotBlank(url) && !url.equals(currentUrl)) return false;
        if (report.hasNonNull("seq") && report.path("seq").asLong(-1L) != currentSeq) return false;
        return true;
    }

    /**
     * 推送**曲目组**（环节 / 仪式「选择资源」多选时）。
     *
     * <p>与单曲推送的差别只在「播完放什么」：组内按顺序走，{@code loop=true} 走完回到第一首，
     * false 则停在最后一首。推进由服务端负责改 {@code url}，各屏仍然只渲染快照。
     */
    public void onMusicPushGroup(List<ScreenSnapshotDto.CueTrack> tracks, boolean loop) {
        if (tracks == null || tracks.isEmpty()) return;
        synchronized (lock) {
            val m = snap.getMusic();
            m.setCuePlaylist(new ArrayList<>(tracks)).setCueLoop(loop);
            applyCueTrack(m, tracks.get(0));
        }
        publish();
    }

    /**
     * 推送**视频组**（多选时）。
     *
     * <p>刻意**不用** `<video>` 的原生 {@code loop}：原生循环永远不会「播完」，
     * 服务端就收不到切片时机、也走不到下一段。组内推进全在服务端。
     */
    public void onVideoGroup(List<ScreenSnapshotDto.CueTrack> tracks, boolean loop, String mode,
                             boolean muted, boolean pauseMusic) {
        if (tracks == null || tracks.isEmpty()) return;
        synchronized (lock) {
            val v = snap.getVideo();
            v.setCuePlaylist(new ArrayList<>(tracks)).setCueLoop(loop);
        }
        val first = tracks.get(0);
        onVideo(first.getUrl(), mode, first.getName(), false, muted, pauseMusic);
    }

    /** 还原音乐到「进入环节 / 仪式之前」的状态（「恢复仪式前」用）。播放位置归零：位置不可回溯。 */
    public void onMusicRestore(String url, String name, boolean pushed, boolean playing) {
        synchronized (lock) {
            val m = snap.getMusic();
            m.setCuePlaylist(new ArrayList<>()).setCueLoop(true);
            if (StringUtils.isBlank(url)) {
                m.setPushed(false).setUrl("").setName("").setPosition(0).setPositionedAt(now())
                        .setPlaying(false).setStopped(true).setDuration(0).setSeq(m.getSeq() + 1);
            } else {
                m.setPushed(pushed).setUrl(url).setName(StringUtils.trimToEmpty(name))
                        .setPosition(0).setPositionedAt(now()).setPlaying(playing).setStopped(!playing)
                        .setDuration(durationSeconds(url)).setSeq(m.getSeq() + 1);
            }
        }
        publish();
    }

    /** 还原视频层到「进入环节 / 仪式之前」的状态（收起 / 重新出现并播放） */
    public void onVideoRestore(String url, String name, boolean visible, boolean playing,
                               String mode, boolean loop) {
        synchronized (lock) {
            val v = snap.getVideo();
            v.setCuePlaylist(new ArrayList<>()).setCueLoop(false);
            if (StringUtils.isBlank(url) || !visible) {
                v.setVisible(false).setPlaying(false).setUrl("").setName("")
                        .setPosition(0).setPositionedAt(now()).setDuration(0).setSeq(v.getSeq() + 1);
            } else {
                v.setVisible(true).setUrl(url).setName(StringUtils.trimToEmpty(name))
                        .setMode("window".equals(mode) ? "window" : "full").setLoop(loop)
                        .setPosition(0).setPositionedAt(now()).setPlaying(playing)
                        .setDuration(durationSeconds(url)).setSeq(v.getSeq() + 1);
            }
        }
        publish();
    }

    /** 照片墙是否循环轮播（环节「选择资源」里可关掉循环：这组只放一遍） */
    public void setPhotoLoop(boolean loop) {
        synchronized (lock) {
            snap.getPhoto().setLoop(loop);
        }
        publish();
    }

    /**
     * 在「环节曲目组」内走带。
     *
     * <p>曲目组是**显式的现场指令**，所以它压过全局播放模式：即使 musicMode=once，
     * 组里也有下一首可放（除非 loop=false 且已到最后一首）。
     *
     * @return true = 已按组处理完（调用方不要再按歌单/模式决定）
     */
    private boolean advanceCueMusic(int step) {
        val m = snap.getMusic();
        val list = m.getCuePlaylist();
        if (list == null || list.isEmpty()) return false;
        val next = indexOfUrl(list, m.getUrl()) + step;
        if (next < 0) {
            // 往回走越过第一首：循环就绕到最后一首，不循环就停在第一首重播
            applyCueTrack(m, list.get(m.isCueLoop() ? list.size() - 1 : 0));
            return true;
        }
        if (next >= list.size()) {
            if (!m.isCueLoop()) {
                m.setPlaying(false).setStopped(true).setPosition(0).setPositionedAt(now());
                m.setSeq(m.getSeq() + 1);
                return true;
            }
            applyCueTrack(m, list.get(0));
            return true;
        }
        applyCueTrack(m, list.get(next));
        return true;
    }

    /** 组内推进视频；已无下一段返回 false（调用方按「收起视频层」处理） */
    private boolean advanceCueVideo() {
        val v = snap.getVideo();
        val list = v.getCuePlaylist();
        if (list == null || list.isEmpty()) return false;
        val next = indexOfUrl(list, v.getUrl()) + 1;
        if (next >= list.size()) {
            if (!v.isCueLoop()) return false;
            applyCueVideo(v, list.get(0));
            return true;
        }
        applyCueVideo(v, list.get(next));
        return true;
    }

    private void applyCueTrack(ScreenSnapshotDto.Music m, ScreenSnapshotDto.CueTrack track) {
        m.setPushed(true).setUrl(track.getUrl()).setName(StringUtils.trimToEmpty(track.getName()))
                .setPosition(0).setPositionedAt(now()).setPlaying(true).setStopped(false)
                .setDuration(durationSeconds(track.getUrl())).setSeq(m.getSeq() + 1);
    }

    private void applyCueVideo(ScreenSnapshotDto.Video v, ScreenSnapshotDto.CueTrack track) {
        v.setVisible(true).setUrl(track.getUrl()).setName(StringUtils.trimToEmpty(track.getName()))
                .setPosition(0).setPositionedAt(now()).setPlaying(true)
                .setDuration(durationSeconds(track.getUrl())).setSeq(v.getSeq() + 1);
    }

    private static int indexOfUrl(List<ScreenSnapshotDto.CueTrack> list, String url) {
        for (int i = 0; i < list.size(); i++) {
            if (StringUtils.equals(list.get(i).getUrl(), url)) return i;
        }
        return -1;
    }

    /** 收起视频层，并把「因视频让位而暂停」的背景音乐接回来——只接回自己让位的那些 */
    private void closeVideo(ScreenSnapshotDto.Video v) {
        v.setPlaying(false).setVisible(false).setSeq(v.getSeq() + 1);
        val m = snap.getMusic();
        if (m.isYieldedByVideo()) {
            m.setYieldedByVideo(false).setPositionedAt(now()).setPlaying(true);
            m.setSeq(m.getSeq() + 1);
        }
    }

    /** 播完：按播放模式决定下一首（服务端唯一决策点） */
    private void onMusicEnded(ScreenSnapshotDto.Music m) {
        val mode = effectiveMusicMode();
        if (advanceCueMusic(1)) return;
        if (m.isPushed()) {
            /*
             * 插播曲目（不在歌单里的外链 / 临时曲）播完：**回到歌单接着往下走**。
             *
             * <p>`playlistIndex` 在插播期间一直留在原位，所以直接按它续上即可，
             * 语义就是「插一首进去，播完接着原来的往下」。歌单为空时
             * {@link #applyPlaylistTrack} 会把它落成停止态。
             */
            m.setPushed(false);
            applyPlaylistTrack(m, m.getPlaylistIndex(), true);
            return;
        }
        val list = playlist();
        if (list.size() <= 1) {
            if ("once".equals(mode)) {
                m.setPlaying(false).setStopped(true).setPosition(0).setPositionedAt(now());
            } else {
                m.setPosition(0).setPositionedAt(now()).setPlaying(true).setStopped(false);
            }
            m.setSeq(m.getSeq() + 1);
            return;
        }
        switch (mode) {
            case "single" -> applyPlaylistTrack(m, m.getPlaylistIndex(), true);
            case "once" -> {
                m.setPlaying(false).setStopped(true).setPosition(0).setPositionedAt(now());
                m.setSeq(m.getSeq() + 1);
            }
            case "random" ->
                    applyPlaylistTrack(m, ThreadLocalRandom.current().nextInt(list.size()), true);
            default -> advanceMusic(1);
        }
    }

    // ==================================================================
    //  随时间的推进（照片墙自动轮播）
    // ==================================================================

    /**
     * 每 500ms 推进一次「随时间自己会变的东西」：照片墙翻页、以及媒体播完。
     *
     * <p>为什么由服务端推进而不是各屏本地计时：本地计时正是「大屏与预览窗不同步」的根因——
     * 两个实例的计时器起点不同、暂停历史不同，当前张就永久错开。交给服务端推进后，
     * 所有屏只是渲染同一份状态。
     *
     * <p>用「按已流逝倍数一次补足」而不是「每次 +1」，是为了在 tick 被 GC / 线程调度
     * 拖慢时不会累积漂移。
     */
    @Scheduled(fixedDelay = 500)
    public void tick() {
        var changed = false;
        synchronized (lock) {
            val p = snap.getPhoto();
            val total = photoTotal();
            if (p.getTotal() != total) {
                p.setTotal(total);
                changed = true;
                log.info("[大屏服务] 可轮播照片数变为 {} 张", total);
            }
            // 首次进入：enteredAt 还是 0，若直接算 elapsed 会得到「从 1970 年到现在」的离谱值，
            // 一次补足到荒谬的下标、并把 enteredAt 顶到未来导致之后再也不推进。这里先落定起点。
            if (p.getEnteredAt() <= 0) {
                p.setEnteredAt(now());
            }
            // 暂停中 / 已停止（整层收起）/ 只有一张（或没有）时不推进，但上面的 total 变化仍要播出去
            if (!p.isPaused() && !p.isHidden() && total > 1) {
                val intervalMs = Math.max(1, p.getIntervalSec()) * 1000L;
                val elapsed = now() - p.getEnteredAt();
                if (elapsed >= intervalMs) {
                    val steps = elapsed / intervalMs;
                    // 一格恒一张（2026-11-07 删掉并排）：所有屏共用同一个 index，
                    // 不再需要「按这块屏的几何跳步」——那正是多屏进度冲突的根源。
                    val wrapped = p.getIndex() + steps >= total;
                    p.setIndex((int) ((p.getIndex() + steps) % total));
                    p.setEnteredAt(p.getEnteredAt() + steps * intervalMs);
                    p.setSeq(p.getSeq() + 1);
                    changed = true;
                    if (wrapped && !p.isLoop()) {
                        // 「这组照片只放一遍」：走完一轮停住，并停在**最后一张**（不是回到第 0 张）
                        p.setIndex((int) (total - 1)).setPaused(true).setPausedAt(now());
                    }
                }
            }
            changed |= advanceMedia();
        }
        if (changed) publish();
    }

    /**
     * 随时间的推进（续）：音乐 / 视频「播完」——<b>由服务端自己判定，不依赖任何屏上报</b>。
     *
     * <p>为什么必须有这一条：现场大屏不在线时（只开控制台预览窗，而上行因「预览只是镜像」
     * 被后端丢弃），没有任何客户端会报 {@code ended}——歌单会卡在最后一秒、控制台进度条
     * 一路涨过时长，「大屏服务独立负责展示状态」就落了空。
     * 曲目时长在上传时就已入库（{@code media.duration_ms}），服务端据此完全能自己算到片尾；
     * 客户端上报因此降级为<b>加速信号</b>（让切片更跟手），不再是唯一依据。
     *
     * <p>容差刻意比上报型更严（见 {@link #END_TIMELINE_OVERDUE_SECONDS}）：有屏在线时永远是屏先报，
     * 服务端不会抢在音频之前两秒把歌尾剪掉。
     *
     * <p>调用方须持有 {@link #lock}；返回是否改动了权威状态。
     */
    private boolean advanceMedia() {
        var changed = false;
        val m = snap.getMusic();
        if (m.isPlaying() && StringUtils.isNotBlank(m.getUrl())) {
            if (m.getDuration() <= 0) {
                val resolved = durationSeconds(m.getUrl());
                if (resolved > 0) {
                    m.setDuration(resolved);
                    changed = true;
                }
            }
            if (endedAccepted(progressOf(m.getPosition(), m.getPositionedAt()), m.getDuration(),
                    lastMusicEndedAt, -END_TIMELINE_OVERDUE_SECONDS)) {
                lastMusicEndedAt = now();
                onMusicEnded(m);
                changed = true;
            }
        }
        val v = snap.getVideo();
        // 循环播放的视频永远不会「播完」；只有可见且在播的才判定
        if (v.isVisible() && v.isPlaying() && !v.isLoop() && StringUtils.isNotBlank(v.getUrl())) {
            if (v.getDuration() <= 0) {
                val resolved = durationSeconds(v.getUrl());
                if (resolved > 0) {
                    v.setDuration(resolved);
                    changed = true;
                }
            }
            if (endedAccepted(progressOf(v.getPosition(), v.getPositionedAt()), v.getDuration(),
                    lastVideoEndedAt, -END_TIMELINE_OVERDUE_SECONDS)) {
                lastVideoEndedAt = now();
                if (!advanceCueVideo()) closeVideo(v);
                changed = true;
            }
        }
        return changed;
    }

    /**
     * 取媒体时长（秒）：曲目若来自媒体库（{@code /media/raw/{id}}），时长在上传时即已入库，
     * 服务端不必依赖任何屏上报就能知道它什么时候放完；外链取不到则返回 0（退化为等上报）。
     *
     * <p>按时长长期缓存：一首歌的时长不会变，而 tick 每 500ms 就会问一次。
     */
    private double durationSeconds(String url) {
        val id = mediaIdOf(url);
        if (id <= 0 || mediaService == null) return 0;
        val cached = durationCache.get(id);
        if (cached != null) return cached;
        // 负缓存：最近查过但没查到（例如音频的时长还没回填），先别在 500ms 的 tick 里反复问库
        val missAt = durationMissAt.get(id);
        if (missAt != null && now() - missAt < DURATION_MISS_TTL_MS) return 0;
        double seconds = 0;
        try {
            val media = mediaService.getById(id);
            if (media != null && media.getDurationMs() != null && media.getDurationMs() > 0) {
                seconds = media.getDurationMs() / 1000.0;
            }
        } catch (Exception e) {
            log.warn("[大屏服务] 读取媒体时长失败（id={}）：{}", id, e.getMessage());
            durationMissAt.put(id, now());
            return 0;
        }
        if (seconds > 0) {
            durationCache.put(id, seconds);
            durationMissAt.remove(id);
        } else {
            durationMissAt.put(id, now());
        }
        return seconds;
    }

    /** 从 {@code /media/raw/{id}} 或 {@code /media/raw/{id}.ext} 取出媒体库 id；非媒体库地址返回 0 */
    private static int mediaIdOf(String url) {
        if (StringUtils.isBlank(url)) return 0;
        val marker = "/media/raw/";
        val at = url.indexOf(marker);
        if (at < 0) return 0;
        var rest = url.substring(at + marker.length());
        val dot = rest.indexOf('.');
        if (dot >= 0) rest = rest.substring(0, dot);
        val query = rest.indexOf('?');
        if (query >= 0) rest = rest.substring(0, query);
        try {
            return Integer.parseInt(rest.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    /** 生效配置里的照片间隔（秒），取自 {@code /config/public} 的 screen 段 */
    private int effectiveIntervalSec() {
        val screen = effectiveScreen();
        return screen == null || screen.getIntervalSeconds() <= 0 ? 5 : screen.getIntervalSeconds();
    }

    /**
     * 应用就绪后做一次预热：把照片总数与计时起点落定，并播一份首帧快照。
     *
     * <p>为什么不能只靠 {@link #tick()} 自己收敛：{@code @Scheduled} 在容器 refresh 之后
     * 立即开始跑，而此时数据库连接池 / {@code spring.sql.init} 刚收尾，首几次统计
     * 可能拿到 0；一旦 {@code total=0}，{@code enteredAt} 与下标都不会推进（因为「只有一张
     * 或没有」是不推进的），表现为「启动后头一两分钟大屏不翻页」。
     * 挂 {@link ApplicationReadyEvent}（一切就绪后）把基线钉死，窗口即消失。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void warmUp() {
        val total = photoTotal();
        synchronized (lock) {
            snap.getPhoto().setTotal(total).setEnteredAt(now());
        }
        log.info("[大屏服务] 就绪：可轮播照片 {} 张，照片间隔 {} 秒", total, effectiveIntervalSec());
        publish();
    }

    // ==================================================================
    //  内部工具
    // ==================================================================

    private static long now() {
        return System.currentTimeMillis();
    }

    /** 把「正在播」的推算进度固化回 {@code position}（暂停 / 让位前必须先固化，否则恢复时会凭空前跳） */
    private static void freezePosition(boolean playing, double position, long positionedAt,
                                       java.util.function.DoubleConsumer setter) {
        if (!playing || positionedAt <= 0) return;
        setter.accept(position + (now() - positionedAt) / 1000.0);
    }

    /** 若推算值与上报值差超过容差，则以实际为准重新定位。返回是否改动。 */
    private static boolean rebaseIfDrifted(boolean playing, double reported,
                                           ScreenSnapshotDto.Music m) {
        if (!playing || reported < 0) return false;
        val computed = m.getPosition() + (now() - m.getPositionedAt()) / 1000.0;
        if (Math.abs(reported - computed) <= DRIFT_TOLERANCE_SECONDS) return false;
        m.setPosition(reported).setPositionedAt(now());
        return true;
    }

    /**
     * 若推算值与上报值差超过容差，则以实际为准重新定位。返回是否改动。
     *
     * <h3>★ 非循环：只接受「往前纠偏」（2026-11-06「视频一直重复循环开头」）</h3>
     *
     * <p>纠偏的本意是「客户端比时间轴快了，把它拉回来」；但一块**卡住的屏**（缓冲、
     * 被系统挂起、标签页冻结）会以 {@code playing=true} + 停在原地的 {@code current}
     * 反复上报 —— 双向纠偏会把这些上报当成权威，把服务端的播放头一路往回拽。
     * 之后每块屏的漂移纠正又按这个「被拽回去的」播放头 seek，于是**整场视频反复回到开头**。
     *
     * <p>往回跳只能由**显式指令**触发（{@code media-seek} / 重推 / next），它们都会
     * {@code seq+1} 并直接改 {@code position}，不依赖这条路径。所以非循环时只认
     * {@code reported > computed}：客户端超前 → 跟着它；客户端落后 → 一个字节都不动，
     * 由它自己的漂移纠正往前追。
     *
     * <h3>循环：仍然双向采纳</h3>
     *
     * <p>循环时「现在第几秒」只有元素自己知道（它按自己的解码时长绕回），服务端推算
     * 出来的值一到片尾就没意义。客户端那边（{@code VideoOverlay.expectedTimeOf}）
     * 已经**放弃按快照对齐**，所以把上报当成权威不会引起 seek 打架；
     * 保留双向采纳，控制台的进度条才能跟着一圈圈走，而不是死在 0。
     */
    private static boolean rebaseIfDrifted(boolean playing, double reported,
                                           ScreenSnapshotDto.Video v) {
        if (!playing || reported < 0) return false;
        val computed = v.getPosition() + (now() - v.getPositionedAt()) / 1000.0;
        val diff = reported - computed;
        val accept = v.isLoop() ? Math.abs(diff) > DRIFT_TOLERANCE_SECONDS : diff > DRIFT_TOLERANCE_SECONDS;
        if (!accept) return false;
        v.setPosition(reported).setPositionedAt(now());
        return true;
    }

    /** 把歌单第 index 首设为当前曲目（同时换掉时长，见下） */
    private void applyPlaylistTrack(ScreenSnapshotDto.Music m, int index, boolean play) {
        val list = playlist();
        if (list.isEmpty()) {
            m.setUrl("").setName("").setPlaying(false).setStopped(false)
                    .setPosition(0).setPositionedAt(now()).setDuration(0).setSeq(m.getSeq() + 1)
                    .setNextUrl("");
            return;
        }
        val idx = ((index % list.size()) + list.size()) % list.size();
        val track = list.get(idx);
        val url = track.getUrl() == null ? "" : track.getUrl();
        /*
         * 下一首（只给大屏预加载用）：顺序播放才可预测；random 猜不着、single/once 不会切过去，
         * 给空串让客户端别白下载一首 9 MB 的曲子。
         */
        val nextUrl = "sequence".equals(effectiveMusicMode()) && list.size() > 1
                ? StringUtils.defaultString(list.get((idx + 1) % list.size()).getUrl())
                : "";
        m.setPlaylistIndex(idx)
                .setUrl(url)
                .setName(track.getName() == null ? "" : track.getName())
                .setPosition(0)
                .setPositionedAt(now())
                .setPlaying(play)
                .setStopped(false)
                // 换曲目必须同时换时长：留着上一首的时长会让控制台刻度错位，
                // 也会让 tick 的「播完」判定按错误长度计算（短歌接长歌时甚至永不切片）
                .setDuration(durationSeconds(url))
                .setSeq(m.getSeq() + 1)
                .setNextUrl(nextUrl);
    }

    /** 歌单切上一首 / 下一首（会先退出「推送」态，回到歌单） */
    private void advanceMusic(int step) {
        if (advanceCueMusic(step)) return;
        val m = snap.getMusic();
        m.setPushed(false);
        val list = playlist();
        if (list.size() <= 1) {
            // 单曲 / 空歌单：next/prev 退化为「从头重播」（docs/08 §6.3 边界 2）
            applyPlaylistTrack(m, 0, true);
            return;
        }
        applyPlaylistTrack(m, m.getPlaylistIndex() + step, true);
    }

    /** 生效歌单；为空则用单曲 musicUrl / musicName 兜底（与前端同一套兜底规则） */
    private List<PublicConfigDto.Screen.Track> playlist() {
        val screen = effectiveScreen();
        if (screen == null) return List.of();
        val list = screen.getMusicPlaylist();
        if (list != null && !list.isEmpty()) return list;
        if (StringUtils.isNotBlank(screen.getMusicUrl())) {
            return List.of(new PublicConfigDto.Screen.Track()
                    .setId(0)
                    .setUrl(screen.getMusicUrl())
                    .setName(StringUtils.defaultIfBlank(screen.getMusicName(), "背景音乐")));
        }
        return List.of();
    }

    /** 播放模式（single/sequence/random/once）；配置缺失回落 sequence */
    private String effectiveMusicMode() {
        val screen = effectiveScreen();
        val mode = screen == null ? null : screen.getMusicMode();
        return StringUtils.isBlank(mode) ? "sequence" : mode;
    }

    /** 曲目在歌单里的下标；不在歌单返回 -1（外链 / 未加入歌单的临时曲） */
    private int indexOfPlaylistUrl(String url) {
        if (StringUtils.isBlank(url)) return -1;
        val list = playlist();
        for (int i = 0; i < list.size(); i++) {
            if (StringUtils.equals(list.get(i).getUrl(), url)) return i;
        }
        return -1;
    }

    private PublicConfigDto.Screen effectiveScreen() {
        if (sitePublicConfigService == null) return null;
        try {
            val config = sitePublicConfigService.effective();
            return config == null ? null : config.getScreen();
        } catch (Exception e) {
            log.warn("[大屏服务] 读取生效配置失败（{}），本次按空配置处理", e.getMessage());
            return null;
        }
    }

    /**
     * 可轮播照片总数：与前端同一套规则——只数「进大屏照片墙」的（{@code screen_enabled=true}），
     * 一张都没标记则退回全部（绝不让大屏变黑）。带 3 秒缓存，避免 500ms tick 打库。
     */
    private long photoTotal() {
        val t = now();
        if (photoTotalCache >= 0 && t - photoTotalCachedAt < PHOTO_TOTAL_TTL_MS) {
            return photoTotalCache;
        }
        long total = 0;
        try {
            if (imageService != null) {
                long marked = imageService.count(
                        Wrappers.<Image>lambdaQuery().eq(Image::getScreenEnabled, true));
                total = marked > 0 ? marked : imageService.count();
            }
        } catch (Exception e) {
            log.warn("[大屏服务] 统计照片总数失败（{}），沿用上次值", e.getMessage());
            return photoTotalCache < 0 ? 0 : photoTotalCache;
        }
        photoTotalCache = total;
        photoTotalCachedAt = t;
        return total;
    }

    /** 照片总数 / 间隔是「配置侧」的量，发布前同步进快照，客户端不必自己再算一遍 */
    private void syncOverlayFromRuntime() {
        if (siteRuntimeState != null) {
            snap.getOverlay()
                    .setBulletEnabled(siteRuntimeState.isBulletEnabled())
                    .setAnnounce(siteRuntimeState.getAnnounce())
                    .setWinners(siteRuntimeState.getWinners())
                    .setCueActive(siteRuntimeState.getCueActive());
        }
        val screen = effectiveScreen();
        snap.getPhoto().setIntervalSec(
                screen == null || screen.getIntervalSeconds() <= 0 ? 5 : screen.getIntervalSeconds());
        if (snap.getPhoto().getEnteredAt() <= 0) {
            snap.getPhoto().setEnteredAt(now());
        }
        // 配置里关掉了背景音乐（默认就是关）时，权威状态也要跟着停：
        // 否则控制台会显示一条「现场根本没在播」的音乐进度条——控制台读的就是这份状态。
        // 注意不清空曲目：操作者手动推过的歌要留在状态里，不清不楚地抹掉反而更难排查。
        if (screen != null && !screen.isMusicEnabled()) {
            val m = snap.getMusic();
            if (m.isPlaying()) {
                // 先把推算到的播放头固化，避免下次开起来凭空跳到更后面
                m.setPosition(m.getPosition() + (now() - m.getPositionedAt()) / 1000.0);
                m.setPositionedAt(now());
                m.setPlaying(false);
            }
        } else if (screen != null && StringUtils.isBlank(snap.getMusic().getUrl())) {
            // 配置里开着音乐、但权威状态里还没有曲目（刚启动 / 刚在后台打开音乐开关）：
            // 落一首歌单首曲。改造后大屏**只渲染快照**，快照没有 url 就没有任何声音——
            // 而改造前是各屏自己读歌单起播，所以这里漏了就会出现「开机没背景音乐」。
            val list = playlist();
            if (!list.isEmpty()) applyPlaylistTrack(snap.getMusic(), 0, true);
        }
    }

    /**
     * 发布权威快照：rev 递增 → 序列化 → 广播给所有屏（含预览窗）→ 顺手推一份控制台状态。
     *
     * <p>序列化放在锁内：快照是整体替换的，绝不能「边改边发」发出半旧半新的 JSON。
     *
     * <p>控制台状态只在真的有人可推时才拼（{@code sessionManagerUtils} 可缺席）：
     * 拼它要读会话数等外部协作对象，无会话时既没有消费者也没必要付这份成本，
     * 更不能因为缺一个可选协作对象就让整条发布链路抛 NPE。
     */
    private void publish() {
        String payload;
        String statusJson = null;
        synchronized (lock) {
            snap.setRev(++rev).setTs(now());
            syncOverlayFromRuntime();
            payload = JsonUtils.toJson(snap);
            if (sessionManagerUtils != null) {
                statusJson = JsonUtils.toJson(buildStatus());
            }
        }
        if (sessionManagerUtils != null) {
            // sendMessageToAll 对 WEDDING_SHOW 会自动镜像一份给 SCREEN_PREVIEW ——
            // 预览窗与现场大屏收到的是**同一份快照**，这正是「逐帧一致」的来源。
            sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(),
                    "大屏状态", payload, DefinedCode.SCREEN_SNAPSHOT);
            // 控制台也收一份快照：进度条/状态据此渲染，不再依赖「某块屏是否在线上报」，
            // 而且快照里带 position/positionedAt，控制台可本地插值，进度条顺滑且零额外请求。
            sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(),
                    "大屏状态", payload, DefinedCode.SCREEN_SNAPSHOT);
            sessionManagerUtils.sendMessageToAll(SessionKeys.ADMIN_WATCH.name(),
                    "控制台状态", statusJson, DefinedCode.CONSOLE_STATUS);
        }
    }

    /** 控制台状态（与 {@code GET /screen/status} 同源，避免两处字段漂移） */
    private ScreenStatusDto buildStatus() {
        return ScreenStatusAssembler.assemble(siteConfigProp, siteRuntimeState,
                sessionManagerUtils, sitePublicConfigService, screenClock, snap);
    }
}
