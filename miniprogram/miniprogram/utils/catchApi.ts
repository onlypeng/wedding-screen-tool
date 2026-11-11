import { httpRequest } from './request'
import baseUrl from './baseUrl'

/** 福气榜的一行（与服务端 CatchStateDto.Row 对应，不含 openid） */
export interface CatchRow {
    rank: number
    nickName: string
    avatarUrl?: string
    /** 接到的福袋个数 */
    count: number
}

/** 接福气轮次状态（与服务端 CatchStateDto 对应） */
export interface CatchState {
    /** 轮次序号：0 = 尚未开局 */
    roundId: number
    running: boolean
    /** 是否开放（站点开关 ∧ 现场开关） */
    enabled: boolean
    startAt: number
    endAt: number
    /** 服务端当前时刻：客户端据此校正本机时钟后算倒计时 */
    serverTs: number
    durationSec: number

    /** 参与人数 */
    total: number
    /** 全场接到的福袋总数 */
    totalCount: number
    ranking: CatchRow[]
    /** 榜上有人 */
    active: boolean
}

/**
 * 接福气接口。
 *
 * <p><b>福袋怎么飘是客户端自己的事</b>：一轮 30 秒里每个客户端会飘出几十个，
 * 若由服务端下发位置，全场几百人就是每秒几万条消息。服务端只认「你点中了几个」，
 * 并按 {@code MAX_DELTA} 夹取单次增量 —— 客户端改包狂点也刷不爆榜单。
 */
export default class catchApi {

    /** 当前轮次状态（公开读） */
    static state = () =>
        httpRequest.get<CatchState>(
            baseUrl + '/catch/state',
            undefined,
            { auth: false, noShowMsg: true, timeout: 8000 }
        )

    /** 报到（USER Token）：进页面调一次 */
    static join = () =>
        httpRequest.get<CatchState>(
            baseUrl + '/catch/join',
            undefined,
            { auth: 'user' }
        )

    /**
     * 上报「又点中了几个」（USER Token，增量）。
     *
     * @param count 增量；服务端对非正数按 1、超过 MAX_DELTA 按上限夹取
     */
    static report = (count: number) =>
        httpRequest.get<CatchState>(
            baseUrl + '/catch/report',
            { count },
            { auth: 'user' }
        )
}
