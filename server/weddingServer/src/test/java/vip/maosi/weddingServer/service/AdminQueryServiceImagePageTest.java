package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import vip.maosi.weddingServer.domain.Image;

/**
 * 「媒体库里不该出现宾客头像」这条要求的落点。
 *
 * <p>图片库里躺着一批历史头像（{@code group_name='avatar'}，早期头像复用图片库留下的）。
 * 相册类查询早就排除它们了，但媒体库分页（{@code /admin/api/image/list}）此前是自己拼
 * 查询构造器 —— 于是「相册里看不到、媒体库里看得到」。这里把「媒体库分页必须起手于
 * {@link ImageService#queryExcludingAvatar()}」钉成断言，谁改回自己拼都会红。
 *
 * <p>standalone + Mockito，不连数据库。三个坑都踩过，写法是被它们逼出来的：
 * <ul>
 *   <li>不能用真的 {@code Wrappers.lambdaQuery()} 当返回值 —— standalone 单测里
 *       MyBatis-Plus 没给实体建 lambda 缓存，{@code excludeAvatar} 里的
 *       {@code Image::getGroupName} 会抛 {@code can not find lambda cache for this entity}；
 *       改用 {@code RETURNS_SELF} 的 mock，链式 {@code .select().orderByDesc()} 原样返回自己。</li>
 *   <li>{@code imageService.page(...)} 是 IService 上的泛型 default 方法，
 *       用 {@code when(...)/doReturn(...)} 去 stub 匹配不上（拿到 null）；
 *       也别用 {@code RETURNS_DEEP_STUBS}（它按声明类型 {@code IPage} 造 mock，
 *       而调用点的静态类型是 {@code Page}，直接 ClassCastException）。</li>
 *   <li>因此这里改用**自定义 Answer**：按方法名给返回值，绕开签名匹配。</li>
 * </ul>
 *
 * @author Alex（工程师）
 */
class AdminQueryServiceImagePageTest {

    @Test
    @DisplayName("媒体库分页必须起手于「排除头像」的查询构造器")
    void imagePage_shouldStartFromAvatarExcludedQuery() {
        @SuppressWarnings("unchecked")
        LambdaQueryWrapper<Image> wrapper = (LambdaQueryWrapper<Image>) Mockito.mock(
                LambdaQueryWrapper.class, Mockito.RETURNS_SELF);
        IPage<Image> empty = new Page<>();

        ImageService imageService = Mockito.mock(ImageService.class, invocation -> {
            switch (invocation.getMethod().getName()) {
                case "queryExcludingAvatar":
                    return wrapper;
                case "page":
                    return empty;
                default:
                    return Mockito.RETURNS_DEFAULTS.answer(invocation);
            }
        });

        AdminQueryService service = new AdminQueryService();
        service.imageService = imageService;

        service.imagePage(1, 10);

        Mockito.verify(imageService).queryExcludingAvatar();
    }
}
