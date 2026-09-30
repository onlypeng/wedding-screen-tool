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
  /** 切换动画时长（毫秒，大屏端夹取 200–5000） */
  transitionMs: number;
  fit: string;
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

/** 仪式模式设置（docs/08 §4.2） */
export interface PublicCeremony {
  /** 切入时推送的公告（留空=不动当前公告） */
  announce: string;
  /** true=切入时静默弹幕（服务端强制拒收） */
  silenceBullet: boolean;
  /** "pause"=切入暂停·结束恢复；空=不干预 */
  musicAction: string;
  /** none/stars/hearts/petals/bokeh/snow；空=不干预 */
  background: string;
}

/** 单个环节（四通道绑定，docs/08 §4.2） */
export interface PublicCueItem {
  id: string;
  name: string;
  /** 环节音乐 media 表 id（空 = 不切歌；服务端据此现解析 musicUrl/musicName） */
  musicId: number | null;
  musicAction: string;
  /** 派生：服务端按 musicId 现解析，不入库 */
  musicUrl: string;
  musicName: string;
  announce: string;
  keepBullet: boolean;
  mediaType: string;
  imageUrls: string[];
  videoUrl: string;
  videoName: string;
  display: string;
  loopSeconds: number;
  imageAction: string;
  imageDisplay: string;
  imageLoopSeconds: number;
  videoAction: string;
  videoDisplay: string;
  background: string;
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
  musicPlaylist: PublicTrack[];
  transitionMs: number;
}
