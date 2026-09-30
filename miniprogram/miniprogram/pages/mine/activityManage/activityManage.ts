import api from "../../../utils/manage/activityManageApi"
Page({

  /**
   * 页面的初始数据
   */
  data: {
    text: "",
    list: [] as any[],
    newList: [] as any[]
  },

  /**
   * 生命周期函数--监听页面加载
   */
  onLoad() {
    this.getList()
  },

  getList() {
    api.getActivityWinList({ code: "timePrize" }).then((res) => {
      if (res.code == 200) {
        this.setData({
          list: res.data,
          newList: res.data
        })
      }
    }).finally(() => {
      wx.stopPullDownRefresh()
    })
  },

  textChange(e: any) {
    // 中奖人搜索：按中奖人 openid（数据展示，非登录态）匹配
    let newList = this.data.list.filter((item: any) => {
      return (item.openid.indexOf(e.detail.value) >= 0)
    })
    this.setData({
      newList: newList
    })
  },

  onChange(e: any) {
    // openid 为被操作的中奖人标识；调用者身份由 ADMIN Token 决定
    api.setGetInfo({
      openid: e.currentTarget.dataset.openid,
      state: e.detail.value
    })
  },

  /**
   * 页面相关事件处理函数--监听用户下拉动作
   */
  onPullDownRefresh() {
    this.getList()
  }
})
