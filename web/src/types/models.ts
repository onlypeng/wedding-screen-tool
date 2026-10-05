/** 与后端 Domain / DTO 对应的前端实体类型（字段名与旧 JSON 完全一致） */

export interface User {
  id: number;
  openid: string;
  signDate: string;
  avatarUrl: string;
  nickName: string;
  lastLoginDate: string;
  gender?: string;
  province?: string;
  country?: string;
  city?: string;
  ban?: boolean;
  banDate?: string;
}

export interface ActivityPrize {
  id: number;
  prizeName: string;
  count: number;
  activityId: number;
  order: string;
}

export interface Activity {
  id: number;
  activityName: string;
  activityEndDate: string;
  winNum: number;
  code: string;
  activityDesc: string;
}

export interface ActivityInfo extends Activity {
  prizeList: ActivityPrize[];
}

export interface ActivityWinUser {
  userName: string;
  avatarUrl: string;
  openid: string;
  prizeName: string;
  prizeNum: number;
  isGet: boolean;
}

export interface Bullet {
  id: number;
  date: string;
  text: string;
  uid: number;
}

export interface BulletManageItem extends Bullet {
  isUserBan: boolean;
  nickName: string;
  avatarUrl: string;
}

/** WS 弹幕广播载荷（data 为它的 JSON 字符串） */
export interface BulletPayload {
  nickName: string;
  url: string;
  text: string;
}

export interface ImageItem {
  id: number;
  filename: string;
  fileType: string;
  fileSize: number;
  /** Base64（Jackson 对 byte[] 的默认序列化） */
  fileData: string;
  /** 是否进大屏照片墙轮播（`Image` 域新增列，`/image/list` 随之带出；旧库可能缺省） */
  screenEnabled?: boolean;
}

/**
 * 大屏照片墙元信息（`GET /image/screen-list`）。
 *
 * 与 {@link ImageItem} 的差别：**不含 `fileData`**。图片统一走 `/image/raw/{id}` 直链，
 * 既有 HTTP 缓存、又不用把整张图的 Base64 塞进列表响应里。
 */
export interface ImageMetaItem {
  id: number;
  filename: string;
  fileType: string;
  fileSize: number;
  /** 可直接用于 `<img src>` 的相对地址（`/image/raw/{id}`） */
  url: string;
  screenEnabled: boolean;
}

export interface LoginResult {
  token: string;
  openid?: string;
  role: 'USER' | 'ADMIN';
  expiresIn: number;
}

/** 微信 H5 签名 + 分享四要素（GET /wxconfig/getH5Config） */
export interface H5Config {
  url?: string;
  /** 公众号唯一标识（后端字段名小写 appid） */
  appid: string;
  nonceStr: string;
  timestamp: string;
  signature: string;
  link: string;
  title: string;
  desc: string;
  imgUrl: string;
}

// ======================================================================
// 管理台（/admin）扩容：与后端 DTO 一一对应的类型（docs/06 §9.2）
// ======================================================================

/** 统一分页返回体（形状照后端 PageResultDto） */
export interface PageResultDto<T> {
  records: T[];
  /** 满足条件的总条数 */
  total: number;
  pageNum: number;
  pageSize: number;
  /** 总页数（前端据此禁用「下一页」） */
  pages: number;
}

/** 管理台概览统计（GET /admin/api/overview），字段名照后端（已核销为 gotCount） */
export interface AdminOverviewDto {
  activityCount: number;
  joinCount: number;
  winCount: number;
  /** 已核销（已领取）的中奖记录数 */
  gotCount: number;
  bulletCount: number;
  imageCount: number;
  userCount: number;
  bannedUserCount: number;
}

/** 管理台活动视图：活动本体 + 统计值（GET /admin/api/activity/list） */
export interface ActivityAdminDto {
  id: number;
  activityName: string;
  code: string;
  activityEndDate: string;
  winNum: number;
  activityDesc: string;
  prizeCount: number;
  joinCount: number;
  winCount: number;
  /** 是否已经开奖 */
  drawn: boolean;
}

/** 管理台奖品视图（形状同为后端 ActivityPrize；保留别名便于阅读） */
export type PrizeAdminDto = ActivityPrize;

/** 管理台中奖名单条目（GET /admin/api/win/list） */
export interface WinnerAdminDto {
  /** activity_win.id，操作时用它定位 */
  id: number;
  userId: number;
  userName: string;
  openid: string;
  avatarUrl: string;
  prizeId: number;
  prizeName: string;
  date: string;
  isGet: boolean;
}

/** 活动参与名单条目（GET /admin/api/join/list） */
export interface JoinAdminDto {
  id: number;
  activityId: number;
  activityName: string;
  userId: number;
  userName: string;
  avatarUrl: string;
  /** 是否已经中奖 */
  isWin: boolean;
  date: string;
}

/** 图片元信息（GET /admin/api/image/list）：不含 Base64，url 指向 /image/raw/{id} */
export interface ImageMetaDto {
  id: number;
  filename: string;
  fileType: string;
  fileSize: number;
  /** 可直接用于 <img src> 的相对地址（需拼 API_BASE_URL） */
  url: string;
  /** 是否进大屏照片墙轮播（docs/08 §2.4，image/screen-batch 写入） */
  screenEnabled: boolean;
  /** 分组（单选归属），空串 = 未分组（统一媒体库 docs/11 §1.3，与 MediaMetaDto 对齐） */
  groupName?: string;
  /** 标签（逗号分隔的原始串，前端自行 split）（统一媒体库 docs/11 §1.3） */
  tags?: string;
}

/** 用户管理条目（后端直接返回 User 实体；保留别名便于阅读） */
export type UserAdminDto = User;

/** 弹幕分页条目（形状同 BulletManageDto，复用既有 BulletManageItem） */
export type BulletPageItem = BulletManageItem;

/** 曲库条目元信息（GET /media/list）：不含音频二进制 */
export interface MediaMetaDto {
  id: number;
  /** 展示名，管理台里认的名字 */
  name: string;
  filename: string;
  fileType: string;
  fileSize: number;
  mediaKind: string;
  /** 可直接用于 <audio src> 的相对地址 */
  url: string;
  groupName: string;
  tags: string;
  screenEnabled: boolean;
  /** 媒体时长（毫秒），null = 尚未探测到 */
  durationMs: number | null;
}

/** 公开配置（GET /config/public）：品牌 / 地图 / 分享 / 功能 / 邀请函 / 大屏 / 环节 / 小程序 */
export interface PublicConfigDto {
  activityCode: string;
  brand: PublicBrand;
  map: PublicMap;
  share: PublicShare;
  features: PublicFeatures;
  invite: PublicInvite;
  screen: PublicScreen;
  /** 环节编排（docs/08 §4.2，一期先定形状） */
  cue: PublicCue;
  mini: PublicMini;
  wechatEnabled: boolean;
}

export interface PublicBrand {
  groom: string;
  bride: string;
  weddingDate: string;
  dateShort: string;
  place: string;
  address: string;
  contact: string;
  title: string;
}

export interface PublicMap {
  ak: string;
  longitude: number;
  latitude: number;
  zoom: number;
  placeName: string;
}

export interface PublicShare {
  link: string;
  title: string;
  desc: string;
  imageUrl: string;
}

export interface PublicFeatures {
  sendBullet: boolean;
}

/** 一张邀请函照片：id 指向 image 表，url 可直接引用 */
export interface InvitePhoto {
  id: number;
  url: string;
}

/** 照片槽位的显示焦点与缩放 */
export interface InviteFocal {
  x: number;
  y: number;
  s: number;
}

export interface PublicInvite {
  layout: string;
  photos: InvitePhoto[];
  musicUrl: string;
  musicName: string;
  musicEnabled: boolean;
  videoUrl: string;
  copy: Record<string, string>;
  rsvpEnabled: boolean;
  commentsEnabled: boolean;
  photoFocal: Record<string, InviteFocal>;
}

/** 歌单曲目（docs/08 §4.1，PublicScreen.musicPlaylist 的元素） */
export interface PublicTrack {
  id: number;
  url: string;
  name: string;
}

/**
 * 大屏图片墙展示配置（密码字段绝不出现在这里，仅派生 passwordRequired）。
 * 一期新增字段见 docs/08 §4.1（transitionMs/background/backgroundColor/musicMode/
 * masterMute/musicPlaylist + video* 7 项）。
 */
export interface PublicScreen {
  template: string;
  effect: string;
  intervalSeconds: number;
  /** 切换动画时长（毫秒，大屏端夹取 **0–2000**；0 = 不做过渡，直接切换） */
  transitionMs: number;
  /**
   * 显示方式：`face` 智能聚焦（照片铺满，按主体/人脸定位裁切）/ `contain` 完整显示（不裁切）。
   * 历史值（auto/blur/cover/… ）由大屏端归一到 `contain`。
   */
  fit: string;
  /**
   * 照片与背景之间的遮罩：off / solid 纯色 / frost 磨砂玻璃 / gradient 图片主色渐变 /
   * blur 照片模糊 / mirror 镜像反射 / tile 平铺马赛克（未知值回落 blur）。
   */
  mask: string;
  /** 遮罩不透明度 0–100（0 = 完全透明与关闭等价，100 = 不透明） */
  maskOpacity: number;
  /** 纯色遮罩的颜色（`mask=solid` 时有效），如 #101018 */
  maskColor: string;
  /** 背景样式：none/stars/hearts/petals/bokeh/snow（未知值回落 stars） */
  background: string;
  /** 纯色底 / background=none 时的底色 */
  backgroundColor: string;
  musicUrl: string;
  musicName: string;
  musicEnabled: boolean;
  musicVolume: number;
  /** 播放模式：single/sequence/random/once（服务端已把旧 loop/order 归一为 sequence） */
  musicMode: string;
  /** 大屏音乐/视频总开关（关=全场静默，不打断播放） */
  masterMute: boolean;
  /**
   * 只静音背景音乐（视频照常出声）。
   *
   * 与 `masterMute` 是**两个东西**，对应音乐控制台那枚独立的喇叭按钮：
   * 总开关管全场（音乐 + 视频 + 任何音源），本字段只管背景音乐。
   */
  musicMute: boolean;
  /** 歌单（空时按单曲 musicUrl 兜底） */
  musicPlaylist: PublicTrack[];
  videoVolume: number;
  videoMode: string;
  videoLoopMode: string;
  videoAutoPause: boolean;
  videoPhotoYield: boolean;
  videoPauseRestore: boolean;
  videoPhotoPauseRestore: boolean;
  videoPauseEffect: boolean;
  passwordRequired: boolean;
  announcePosition: string;
}

/**
 * 设置项**一侧**的配置（开始侧与结束侧同形，docs/08 §4.2）。
 *
 * 两侧形状相同是刻意的：结束侧同样要能「选择资源」（退出仪式时换一组照片 / 换一首曲子），
 * 形状不同就只能写一半；两侧共用一段执行逻辑也不会漂移。
 */
export interface PublicCueStart {
  /** ''=不干预（保持当前效果，默认）/ pause=暂停 / stop=停止 / resource=选择资源 / restore=恢复仪式前（仅仪式结束侧） */
  mode: string;
  /**
   * 资源标识（`resource` 模式下有效，按设置项含义不同）：
   * 音乐 = media id；视频 = 播放地址；图片 = 图片 id；背景 = 样式名；公告 = 公告文本。
   */
  targets: string[];
  /** 音乐 / 视频 / 图片：在所选组内循环（false = 放完一遍就停） */
  loop: boolean;
  /** 公告：是否常驻（false = 显示 durationSec 秒后自动关闭） */
  persist: boolean;
  /** 公告：显示时长（秒），persist=false 时生效 */
  durationSec: number;
}

/** 设置项**结束**侧：与开始侧同形（见 {@link PublicCueStart}） */
export type PublicCueEnd = PublicCueStart;

/** 一个设置项：开始 + 结束两套 */
export interface PublicCueChannel {
  start: PublicCueStart;
  end: PublicCueEnd;
}

/** 五个设置项（音乐 / 视频 / 图片 / 背景 / 公告），顺序即管理台展示顺序 */
export interface PublicCueChannels {
  music: PublicCueChannel;
  video: PublicCueChannel;
  image: PublicCueChannel;
  background: PublicCueChannel;
  announce: PublicCueChannel;
}

/** 仪式模式设置（与环节同样的五项，每项结束侧多一档「恢复仪式前」） */
export interface PublicCeremony {
  /** true=切入时静默弹幕（服务端强制拒收）；退出仪式按进入前状态还原 */
  silenceBullet: boolean;
  /** 五个设置项 */
  channels: PublicCueChannels;
}

/** 单个环节（五个设置项） */
export interface PublicCueItem {
  id: string;
  name: string;
  /** 是否保持弹幕开放（false = 切入时静默观众弹幕） */
  keepBullet: boolean;
  /** 五个设置项 */
  channels: PublicCueChannels;
}

/** 环节编排容器（docs/08 §4.2） */
export interface PublicCue {
  list: PublicCueItem[];
  ceremony: PublicCeremony;
}

export interface PublicMiniAct {
  title: string;
  joinText: string;
  joinedText: string;
  winText: string;
  loseText: string;
  accent: string;
  bgImage: string;
  showPrizeList: boolean;
}

export interface PublicMiniBul {
  placeholder: string;
  sendText: string;
  emptyText: string;
  offText: string;
  accent: string;
  showSwiper: boolean;
}

export interface PublicMini {
  activity: PublicMiniAct;
  bullet: PublicMiniBul;
}

/** 管理台「站点设置」完整信息（GET /admin/api/setting/public），敏感项已脱敏 */
export interface AdminSiteSettingDto {
  config: PublicConfigDto;
  /** 后台改过的部分（JSON，敏感项已抹除）；从未改过为 null */
  override: unknown | null;
  customized: boolean;
}

/** 大屏当前状态（GET /admin/api/screen/status + WS code 20 同形状，docs/08 §2.1 #1） */
export interface ScreenStatusDto {
  online: number;
  previews: number;
  bulletEnabled: boolean;
  bulletEnabledDefault: boolean;
  activityCode: string;
  announce: string;
  winnersShowing: boolean;
  screenPasswordSet: boolean;
  wsPath: string;
  lifecycle: string;
  /** 照片墙当前停在第几张（0 起；一期大屏不上报，恒 -1） */
  photoIndex: number;
  /** 资源缓存状态（一期空串） */
  cacheState: string;
}

/** 单路媒体实时状态（大屏上行 code 17 的 music / video 段） */
export interface ScreenLiveMedia {
  name: string;
  current: number;
  duration: number;
  playing: boolean;
  stopped: boolean;
  ts: number;
  /**
   * 上报者正在渲染的那份媒体的地址（可选）。
   *
   * <p>服务端据此识别**过期上报**：屏是异步跟上服务端的，刚推了新曲子时某块屏可能还在放
   * 上一份，它上报的 current / duration 说的都是上一份——不带这个字段就会被当成当前曲目的
   * 数据采纳，把权威状态带偏（duration 变成上一首、播放头跳到片尾，然后来回拉锯）。
   * 旧大屏不带此字段，服务端照旧采纳。
   */
  url?: string;
  /** 上报者正在渲染的那份媒体的走带序号（可选，同上；同一首重播时 url 不变，只有它能区分） */
  seq?: number;
}

/** 资源缓存预取进度（code 17 的 cache 段；三期满，服务端规整为 5 字段） */
export interface ScreenCacheProgress {
  /** 已缓存条数 */
  cached: number;
  /** 需要缓存的总条数（0 = 无资源可缓存） */
  total: number;
  /** 是否正在预取（true=同步中，管理台据此显示进度） */
  caching: boolean;
  /** 是否预览态（大屏预览通道，纯展示） */
  preview: boolean;
  /** 上报时间戳（毫秒） */
  ts: number;
}

/**
 * 大屏展示状态快照（WS code 21 / `GET /config/screen-state` 的 `snapshot` 字段）。
 *
 * **权威状态**：由后端「大屏服务」持有，现场大屏与控制台预览窗都只是它的渲染器。
 * 因此这里的字段是「现在应该长什么样」，而不是「请执行某个动作」。
 *
 * 时间轴约定：媒体进度给的是 `position`（定位点）+ `positionedAt`（定位时刻），
 * 当前进度由客户端本地推算（`current = position + (playing ? (now - positionedAt)/1000 : 0)`），
 * 所以服务端不必高频推送，断线期间进度条也照样走。
 *
 * 配置类字段（模板/动画/背景样式与颜色/照片间隔/歌单/音量/播放模式）**不在此处**，
 * 仍走 `/config/public`——两边职责不重叠。
 */
export interface ScreenSnapshot {
  /** 状态版本号：每次权威状态变更 +1，客户端据此丢弃过期快照 */
  rev: number;
  /** 快照生成时刻（epoch 毫秒） */
  ts: number;
  photo: ScreenSnapshotPhoto;
  music: ScreenSnapshotMusic;
  video: ScreenSnapshotVideo;
  overlay: ScreenSnapshotOverlay;
  cache: ScreenCacheProgress & { preview?: boolean };
}

/** 照片墙权威进度（服务端推进，客户端只画） */
export interface ScreenSnapshotPhoto {
  /** 当前第几张（0 起） */
  index: number;
  /** 自动轮播是否暂停 */
  paused: boolean;
  /** 暂停发生的时刻；恢复时服务端会把暂停时长顺延，剩余停留时间不变 */
  pausedAt: number;
  /** 进入当前张的时刻（epoch 毫秒） */
  enteredAt: number;
  /** 自动轮播间隔（秒） */
  intervalSec: number;
  /** 可轮播照片总数（服务端算，客户端不必自己数） */
  total: number;
  /** 每次推进/暂停/跳转 +1，客户端据此强制重放一次入场动画 */
  seq: number;
  /**
   * 照片墙是否被「停止」（控制台 ⏹）：true = 大屏整层不显示照片。
   * 与 {@link paused} 的区别：paused 只是停住翻页节拍、画面还停在当前张；hidden 是收起整层。
   */
  hidden?: boolean;
}

/** 背景音乐权威走带 */
export interface ScreenSnapshotMusic {
  url: string;
  name: string;
  playlistIndex: number;
  /** 是否处于「推送指定音乐」状态（歌单让位） */
  pushed: boolean;
  playing: boolean;
  /** 已停止（区别于暂停）：stop / once 播完，不自动续播 */
  stopped: boolean;
  /** 定位点的播放头（秒） */
  position: number;
  /** 定位时刻（epoch 毫秒） */
  positionedAt: number;
  /** 曲目总时长（秒），0 = 未知（由大屏上行回报） */
  duration: number;
  /** 每次走带动作 +1，客户端据此判断是否需要重新对齐 audio */
  seq: number;
}

/** 推送视频权威状态 */
export interface ScreenSnapshotVideo {
  visible: boolean;
  url: string;
  name: string;
  mode: 'full' | 'window';
  loop: boolean;
  muted: boolean;
  playing: boolean;
  position: number;
  positionedAt: number;
  duration: number;
  seq: number;
}

/** 覆盖层与运行态（弹幕 / 公告 / 中奖 / 环节） */
export interface ScreenSnapshotOverlay {
  bulletEnabled: boolean;
  /** 清屏信号：自增即清空飘动弹幕 */
  clearSeq: number;
  announce: string;
  winners: string;
  cueActive: string;
  /** 环节临时背景覆盖（空串 = 不覆盖，回落配置背景） */
  cueStyle: string;
}

/** 大屏上行 code 17 的 data 形状（管理台据此渲染进度条 + 缓存进度） */
export interface ScreenLiveState {
  music?: ScreenLiveMedia;
  video?: ScreenLiveMedia;
  /** 三期：资源预取进度（大屏经 code 17 回报；无该段表示本次未上报缓存） */
  cache?: ScreenCacheProgress;
}

/**
 * `GET /admin/api/screen/live-state` 的 data（三期 SC3-BE-2）。
 *
 * 三个瞬态字段是 **JSON 字符串**（与 `/config/screen-state`、code 17 同口径），前端需自行 parse。
 */
export interface ScreenLiveStateDto {
  /** 大屏音乐实时态 JSON 串（空串=暂无） */
  screenMusicState: string;
  /** 大屏视频实时态 JSON 串（空串=暂无） */
  screenVideoState: string;
  /** 照片墙进度 JSON 串 `{hash,index,fx,ts}`（空串=未上报） */
  screenProgress: string;
  /** 照片墙当前停在第几张（0 起；未上报 -1） */
  photoIndex: number;
  /** 控制器生命周期：ACTIVE / IDLE / FROZEN */
  lifecycle: string;
}

/** 照片墙进度上报载荷（大屏上行 code 9；服务端存运行态并转发管理台） */
export interface ScreenProgressPayload {
  /** 当前照片标识（大屏自定，管理台据此高亮；可空） */
  hash: string;
  /** 当前张下标（0 起） */
  index: number;
  /** 当前张入场动画类名（可选） */
  fx?: string;
  /** 上报时间戳（毫秒） */
  ts: number;
}

/** `GET /admin/api/cue/list` 的 data：环节编排 + 当前激活环节 id */
export interface CueListResult {
  cue: PublicCue;
  /** 当前激活的环节 id（空串=无进行中环节；`ceremony` 表示仪式模式） */
  active: string;
}

/** 大屏拉齐的展示状态（GET /config/screen-state） */
export interface ScreenStateDto {
  bulletEnabled: boolean;
  announce: string;
  /** 中奖名单 JSON 字符串（[{userName, prizeName, avatarUrl}]）；空串表示不展示 */
  winners: string;
  winnersShowing: boolean;
  activityCode: string;
  screenPasswordSet: boolean;
  template: string;
  effect: string;
  fit: string;
  musicUrl: string;
  musicVolume: number;
  announcePosition: string;
  /** 一期新增（docs/08 §2.5）：大屏重连拉齐所需 */
  background: string;
  backgroundColor: string;
  /** 已归一：single/sequence/random/once */
  musicMode: string;
  masterMute: boolean;
  /** 只静音背景音乐（与 masterMute 全场静音是两个东西） */
  musicMute: boolean;
  musicPlaylist: PublicTrack[];
  transitionMs: number;
  /**
   * 权威大屏状态快照（JSON 字符串，与 WS code 21 的 data 同形状）。
   *
   * 上面那些散字段是**配置/运行态**；本字段才是「大屏服务」持有的**权威动态状态**
   * （当前第几张、音乐播到哪、视频在不在播、环节与覆盖层）。大屏进页 / 断线重连 /
   * 被手动刷新后拉一次它，就能把画面完全对齐到现场应有的样子——瞬时指令不再丢失。
   */
  snapshot?: string | null;
}
