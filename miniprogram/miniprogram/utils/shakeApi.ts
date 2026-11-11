import { httpRequest } from './request'
import baseUrl from './baseUrl'

/** 摇一摇榜单的一行（与服务端 ShakeStateDto.Row 对应，不含 openid） */
export interface ShakeRow {
    rank: number
    nickName: string
    avatarUrl?: string
    count: number
}

/** 摇一摇轮次状态（与服务端 ShakeStateDto 对应） */
export interface ShakeState {
    /** 轮次序号：变化即「换轮了」，本地计数要归零 */
    roundId: number
    /** 本轮是否进行中 */
    running: boolean
    /**
     * 功能是否开放（站点开关 features.shakeGame）。
     *
     * 单独一个字段而不是靠 `running=false` 去猜：「结算期」要显示上一轮榜单并倒计到下一轮，
     * 而「已关闭」要收起玩法并说明原因 —— 两种情况在页面上的表现完全不同。
     */
    enabled: boolean
    /**
     * 是否处于**手动开轮**模式（司仪点「开始新一轮」才开）。
     *
     * <p>它只决定「下一轮什么时候来」，**不决定能不能摇**（那是 `enabled`）。
     * 客户端拿它是为了把 `running=false` 说清楚：自动模式是「马上开始下一轮」，
     * 手动模式是「等主持人喊开始」。
     */
    manual: boolean
    /** 是否有人摇过（大屏据此显隐） */
    active: boolean
    /** 本轮开始 / 结束时刻（服务端时钟，epoch 毫秒） */
    startAt: number
    endAt: number
    /** 服务端当前时刻：客户端用它校正本机时钟差后再算倒计时 */
    serverTs: number
    durationSec: number
    /** 参与人数 / 总次数 */
    total: number
    totalCount: number
    ranking: ShakeRow[]
}

/**
 * 摇一摇接口。
 *
 * <p>权威计数在服务端：客户端只是「数自己摇了几下」并周期上报，名次一律以服务端为准
 * （也因此客户端改包最多摇到服务端设的上限，刷不爆榜单）。
 */
export default class shakeApi {

    /**
     * 当前轮次状态（公开读）。进页面先拉一次，用来对齐轮次与倒计时。
     */
    static state = () =>
        httpRequest.get<ShakeState>(
            baseUrl + '/shake/state',
            undefined,
            { auth: false, noShowMsg: true, timeout: 8000 }
        )

    /** 报到（USER Token）：进页面调一次，把用户资料预热到服务端 */
    static join = () =>
        httpRequest.get<ShakeState>(
            baseUrl + '/shake/join',
            undefined,
            { auth: 'user', noShowMsg: true }
        )

    /**
     * 上报摇动次数（USER Token）。
     *
     * @param count 本次累计增量。调用方应**累积若干次再上报**（例如每 5 下报一次），
     *              别每摇一下发一条请求 —— 现场几百人同时摇会把后端打满。
     */
    static report = (count: number) =>
        httpRequest.get<ShakeState>(
            baseUrl + '/shake/report',
            { count },
            { auth: 'user', noShowMsg: true }
        )
}
