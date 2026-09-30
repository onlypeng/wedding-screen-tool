import api from "../../../utils/manage/imageManageApi"
Page({

    /**
     * 页面的初始数据
     */
    data: {
        originFiles: [] as any[],
        gridConfig: {
            column: 3,
            width: 160,
            height: 160,
        },
        config: {
            count: 1,
        },
    },

    sendImgsToDisplay() {
        api.sendImgsToDisplay().then((res) => {
            if (res.code == 200) {
                wx.showToast({
                    title: "推送成功"
                })
            } else {
                wx.showToast({
                    title: res.msg,
                    icon: "error"
                })
            }
        })
    },

    handleSuccess(e: any) {
        const { files } = e.detail;
        for (const item of files) {
            // 上传走 wx.uploadFile（见 imageManageApi.uploadImage），已注入 ADMIN Token
            api.uploadImage(item.url).then(() => {
                this.setData({
                    originFiles: files,
                });
                this.refresh()
            })
        }
    },
    handleRemove(e: any) {
        const { index } = e.detail;
        const { originFiles } = this.data;
        api.deleteImage({ id: originFiles[index].id }).then((res) => {
            if (res.code == 200) {
                wx.showToast({
                    title: "刪除成功"
                })
                originFiles.splice(index, 1);
                this.setData({
                    originFiles,
                });
            }
        })
    },
    handleClick(e: any) {
        console.log(e.detail.file);
    },


    /**
     * 生命周期函数--监听页面加载
     */
    onLoad() {
        this.refresh()
    },

    refresh() {
        api.list().then((res) => {
            if (res.code == 200) {
                let list: any = []
                res.data.map((e: any) => {
                    let tempObj = {
                        url: "data:" + e.fileType + ";base64," + e.fileData,
                        name: e.filename,
                        type: 'image',
                        id: e.id
                    }
                    list.push(tempObj)
                })
                this.setData({
                    originFiles: list
                })
            }
        })
    },

    /**
     * 页面相关事件处理函数--监听用户下拉动作
     */
    onPullDownRefresh() {
        this.refresh()
    }
})
