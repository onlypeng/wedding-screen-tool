import { httpRequest } from './request'
import baseUrl from './baseUrl'

/** 默契问答榜单的一行（与服务端 QuizStateDto.Row 对应，不含 openid） */
export interface QuizRow {
    rank: number
    nickName: string
    avatarUrl?: string
    /** 用了几秒答对（服务端时钟算的） */
    seconds: number
}

/** 默契问答轮次状态（与服务端 QuizStateDto 对应） */
export interface QuizState {
    /** 轮次序号：0 = 尚未出题 */
    roundId: number
    /** 本轮是否进行中（false 时提交答案会被服务端丢弃） */
    running: boolean
    /** 是否开放（站点开关 ∧ 现场开关） */
    enabled: boolean
    /** 本轮开始 / 结束时刻（服务端时钟，epoch 毫秒） */
    startAt: number
    endAt: number
    /** 服务端当前时刻：客户端据此校正本机时钟后算倒计时 */
    serverTs: number
    /** 本轮时长（秒） */
    durationSec: number

    /** 题目；未开局时为空串 */
    question: string
    /** 选项（2~4 个） */
    options: string[]
    /**
     * 是否已公布答案。
     *
     * <p><b>答案下标不下发</b>：{@code revealed=false} 时 {@link answerIndex} 恒为 -1，
     * 服务端不会把正确答案放进公开读的载荷里（否则抓包就能拿到答案）。
     * 客户端在公布前不要拿它做任何判断。
     */
    revealed: boolean
    /** 正确选项下标；{@code revealed=false} 时恒为 -1 */
    answerIndex: number

    /** 参与人数 */
    total: number
    /** 答对人数 */
    correctCount: number
    ranking: QuizRow[]
    /** 榜上有人 */
    active: boolean
}

/**
 * 默契问答接口。
 *
 * <p>权威在服务端：客户端只能「提交一个选项」，服务端只记第一次（重复提交是空操作），
 * 且只在 {@code running=true} 期间受理 —— 所以早于出题或晚于结算的点击一律无效。
 * 客户端改包最多让自己「答对」，改不了别人的名次。
 */
export default class quizApi {

    /** 当前轮次状态（公开读）：进页面先拉一次，用来对齐轮次与倒计时 */
    static state = () =>
        httpRequest.get<QuizState>(
            baseUrl + '/quiz/state',
            undefined,
            { auth: false, noShowMsg: true, timeout: 8000 }
        )

    /** 报到（USER Token）：进页面调一次，把用户资料预热到服务端 */
    static join = () =>
        httpRequest.get<QuizState>(
            baseUrl + '/quiz/join',
            undefined,
            { auth: 'user' }
        )

    /**
     * 提交答案（USER Token）。
     *
     * <p>走 GET 而不是 POST：与摇一摇的 report 同构（后端同时开放了 GET/POST），
     * 小程序侧 GET 省一个 content-type 分支。
     *
     * @param index 所选选项下标；一人只记一次，重复提交是空操作
     */
    static answer = (index: number) =>
        httpRequest.get<QuizState>(
            baseUrl + '/quiz/answer',
            { index },
            { auth: 'user' }
        )
}
