/**
 * 后端环境地址（迁自旧 `utils/base.ts`）。
 *
 * 依据小程序版本自动切换：
 * - develop（开发版）/ trial（体验版）→ 本地联调地址
 * - release（正式版）→ 线上地址（部署方替换）
 */
const accountInfo = wx.getAccountInfoSync()
const envVersion = (accountInfo.miniProgram && accountInfo.miniProgram.envVersion) || 'release'

const GDEnvs: Record<string, string> = {
    // 本工程后端固定 8899（本机 8888 被主仓库后端占用）；IP 请按你的局域网地址替换
    develop: 'http://192.168.1.24:8899',
    trial: 'http://192.168.1.24:8899',
    release: 'https://XXXXX.com',
}

export default GDEnvs[envVersion]
