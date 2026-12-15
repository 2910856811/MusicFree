/**
 * 内建「云盘」插件
 * 云盘歌曲的 platform = CLOUD_MEDIA_PLATFORM，getByPlatform 路由到此，让云盘歌走与网络插件同一条
 * getMediaSource 路径（SourceCache 按 maxAge 过期后重新解析，每次都能拿到新鲜的临时直链）
 *
 * 不进注册表、不可装卸、恒可用；真实取直链的能力由 core/cloudDrive 在 app/container 注入，
 * 本模块只持有解析函数引用——core 模块之间不互相运行时依赖
 */
import { CLOUD_MEDIA_PLATFORM } from '@/utils/media';

import { buildMethods } from './methods';

import type { Plugin, PluginMethods } from './types';
import type { MediaSource, MusicItem, PluginDefinition } from '@/types';

/** 内容身份：内建插件固定 hash（wire 冻结值，勿改） */
export const cloudPluginHash = 'cloud-plugin-hash';

/** 由 core/cloudDrive 注入：把云盘文件 id 解析成可播音源（临时直链）；未注入时云盘歌不可播 */
type CloudSourceResolver = (fileId: string) => Promise<MediaSource | null>;

let resolveCloudSource: CloudSourceResolver | undefined;

/** 仅 app/container 调：装配云盘音源解析器 */
export function setCloudSourceResolver(
    resolver: CloudSourceResolver | undefined,
): void {
    resolveCloudSource = resolver;
}

const cloudDefinition: PluginDefinition = {
    platform: CLOUD_MEDIA_PLATFORM,
    getMediaSource(item: MusicItem): Promise<MediaSource | null> {
        if (!resolveCloudSource) {
            return Promise.resolve(null);
        }
        return resolveCloudSource(item.id);
    },
};

/** 方法归口：共用 buildMethods 委托 definition（load 恒 ready，无需等待） */
const cloudMethods: PluginMethods = buildMethods({
    platform: CLOUD_MEDIA_PLATFORM,
    getDefinition: () => cloudDefinition,
    ensureLoaded: () => Promise.resolve(),
});

/** 内建云盘插件单例：恒 ready，不参与注册表 / 启停 / 排序 */
export const cloudPlugin: Plugin = {
    platform: CLOUD_MEDIA_PLATFORM,
    hash: cloudPluginHash,
    supportedMethods: new Set<keyof PluginMethods>(['getMediaSource']),
    state: 'ready',
    definition: cloudDefinition,
    methods: cloudMethods,
    load: () => Promise.resolve(),
};
