import { httpRequest } from './request'
import baseUrl from './baseUrl'

/** 心动投票轮次状态（与服务端 VoteStateDto 对应） */
export interface VoteState {
    /** 轮次序号：0 = 尚未发起 */
    roundId: number
    running: boolean
    /** 是否开放（站点开关 ∧ 现场开关） */
    enabled: boolean
    startAt: number
    endAt: number
    /** 服务端当前时刻：客户端据此校正本机时钟后算倒计时 */
    serverTs: number
    durationSec: number

    /** 投票话题；未开局时为空串 */
    question: string
    /** 选项 A 文案 */
    optionA: string
    /** 选项 B 文案 */
    optionB: string

    /** A / B 的票数 */
    countA: number
    countB: number
    /** 总票数 */
    totalCount: number
    /** 有人投过票 */
    active: boolean
    /** 是否已公布结果（公布后高亮赢的那一边） */
    revealed: boolean
}

/**
 * 心动投票接口。
 *
 * <p>可以改投，服务端以最后一次为准（会先把旧票从原阵营扣掉），计数不会虚高。
 * 但服务端<b>不下发「我投了谁」</b>（载荷是全场共享的，带个人选择就要每人一份），
 * 所以客户端必须自己记住本轮投了哪边 —— 页面被销毁后重进就丢了，
 * 表现为「高亮没了但票数里还有我」，这是本页面的已知取舍。
 */
export default class voteApi {

    /** 当前轮次状态（公开读） */
    static state = () =>
        httpRequest.get<VoteState>(
            baseUrl + '/vote/state',
            undefined,
            { auth: false, noShowMsg: true, timeout: 8000 }
        )

    /** 报到（USER Token）：进页面调一次 */
    static join = () =>
        httpRequest.get<VoteState>(
            baseUrl + '/vote/join',
            undefined,
            { auth: 'user' }
        )

    /**
     * 投票（USER Token）。
     *
     * @param index 0 = 选项 A，1 = 选项 B；可重复调用，以最后一次为准
     */
    static pick = (index: number) =>
        httpRequest.get<VoteState>(
            baseUrl + '/vote/pick',
            { index },
            { auth: 'user' }
        )
}
