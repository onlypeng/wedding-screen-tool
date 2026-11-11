package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.fasterxml.jackson.databind.JsonNode;
import lombok.val;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.domain.SiteSetting;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.mapper.SiteSettingMapper;
import vip.maosi.weddingServer.util.AccessCodeCrypto;
import vip.maosi.weddingServer.util.JsonUtils;

import java.util.Date;

/**
 * 站点设置的「后台覆盖值」读写（移植自主仓库，语义一致）。
 *
 * <p>配置有两层：
 * <ul>
 *     <li><b>yaml</b>（{@code site:} 段）—— 默认值；</li>
 *     <li><b>本服务</b> —— 管理台改过的值，只存改动的部分（JSON patch）。</li>
 * </ul>
 * 读取时把两者深合并（对象递归合并、数组整体替换、null 保留原值）；
 * 「恢复默认」只需删掉 key=public 那一行。
 *
 * @author Alex（工程师，移植）
 */
@Service
public class SiteSettingService extends ServiceImpl<SiteSettingMapper, SiteSetting> {

    /** 公开配置覆盖值的 key */
    public static final String PUBLIC_KEY = "public";

    /** 数据库里存的原始覆盖值；没有改过任何设置时返回 null */
    public String rawOverride() {
        SiteSetting row = getById(PUBLIC_KEY);
        return row == null ? null : row.getSettingValue();
    }

    /**
     * 把后台改过的值合并到默认配置上。
     *
     * @param base 由 yaml 生成的默认配置
     * @return 合并后的配置（合并失败时返回 base）
     */
    public PublicConfigDto mergeInto(PublicConfigDto base) {
        val raw = rawOverride();
        if (raw == null || raw.isBlank()) return base;

        val baseNode = JsonUtils.toNode(base);
        val overrideNode = JsonUtils.readTree(raw);
        if (baseNode == null || overrideNode == null) return base;

        // 先掰正 invite.photoFocal 的形状（历史扁平值会让整份 DTO 反序列化失败），再转对象
        val merged = JsonUtils.normalizePhotoFocal(JsonUtils.deepMerge(baseNode, overrideNode));
        val dto = JsonUtils.nodeTo(merged, PublicConfigDto.class);
        return dto == null ? base : dto;
    }

    /**
     * 保存一批改动（与已存的覆盖值再次深合并，面板之间互不覆盖）。
     *
     * <p><b>访问口令的明文在这里被换成哈希</b>（私密锁）：管理台传来
     * {@code invite.accessCode}（明文），落库前换成 {@code invite.accessCodeHash}，
     * 明文一个字节都不进数据库 —— 备份文件就是明文 JSON，口令不能跟着备份走。
     * 传空串表示「解除口令」，此时把已存的哈希也摘掉（deepMerge 的 null 不删键，
     * 必须显式 remove）。
     *
     * @param patch 本次要改的字段（JSON），值为 null 的字段表示「这次没改」
     * @return 合并后的完整覆盖值
     */
    public String savePatch(String patch) {
        val patchNode = JsonUtils.readTree(patch);
        if (patchNode == null) return rawOverride();

        val storedNode = JsonUtils.readTree(rawOverride());
        transformAccessCode(patchNode, storedNode);
        val merged = JsonUtils.deepMerge(storedNode, patchNode);
        val json = JsonUtils.toJson(merged);

        val row = new SiteSetting(PUBLIC_KEY, json, new Date());
        saveOrUpdate(row);
        return json;
    }

    /**
     * 把补丁里的 {@code invite.accessCode}（明文）换成 {@code accessCodeHash}；
     * 空串 = 解除口令（连已存的哈希一起摘掉）。
     *
     * <p>两个节点都可能是 {@code null}（没存过覆盖值）/ 缺 {@code invite} 段 ——
     * 全部判着走，别为这一个字段把整份保存搞炸。
     */
    private void transformAccessCode(JsonNode patchNode, JsonNode storedNode) {
        if (patchNode == null || !patchNode.has("invite")) return;
        val patchInvite = patchNode.get("invite");
        if (patchInvite == null || !patchInvite.isObject() || !patchInvite.has("accessCode")) return;

        val code = patchInvite.get("accessCode").asText("");
        ((com.fasterxml.jackson.databind.node.ObjectNode) patchInvite).remove("accessCode");
        if (code.isBlank()) {
            // 解除口令：已存覆盖里的哈希也要删（patch 里没这个键，deepMerge 不会动它）
            if (storedNode != null) {
                val storedInvite = storedNode.get("invite");
                if (storedInvite instanceof com.fasterxml.jackson.databind.node.ObjectNode obj) {
                    obj.remove("accessCodeHash");
                }
            }
            return;
        }
        ((com.fasterxml.jackson.databind.node.ObjectNode) patchInvite)
                .put("accessCodeHash", AccessCodeCrypto.hash(code));
    }

    /** 恢复默认：删掉覆盖值，配置回到 yaml */
    public void reset() {
        removeById(PUBLIC_KEY);
    }

    /** 是否有过后台改动 */
    public boolean hasOverride() {
        return rawOverride() != null;
    }
}
