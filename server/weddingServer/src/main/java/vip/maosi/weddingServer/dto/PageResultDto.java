package vip.maosi.weddingServer.dto;

import lombok.Data;
import lombok.experimental.Accessors;

import java.util.List;

/**
 * 统一的 {@code 分页} 返回体（形状照主仓库）。
 *
 * @param <T> 记录类型
 * @author Alex（工程师，移植）
 */
@Data
@Accessors(chain = true)
public class PageResultDto<T> {
    private List<T> records;
    /** 满足条件的总条数 */
    private long total;
    private long pageNum;
    private long pageSize;
    /** 总页数，前端据此禁用「下一页」 */
    private long pages;

    public static <T> PageResultDto<T> of(List<T> records, long total, long pageNum, long pageSize) {
        long pages = pageSize <= 0 ? 0 : (total + pageSize - 1) / pageSize;
        return new PageResultDto<T>()
                .setRecords(records)
                .setTotal(total)
                .setPageNum(pageNum)
                .setPageSize(pageSize)
                .setPages(pages);
    }
}
