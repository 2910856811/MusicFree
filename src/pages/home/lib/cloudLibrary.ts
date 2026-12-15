/**
 * 首页「在线音乐」的纯逻辑：递归收集云盘音频、与本地音乐库做文件名/标题对比
 *
 * 对比是启发式的：云盘歌曲按去掉扩展名的文件名归一化（小写、去空白），
 * 本地曲目同时收标题与本地文件名的去扩展名形式，命中任一即视为「本地已有」。
 * 从云盘下载入本地库的条目标题就是文件名去扩展名，故下载完成后能立即对上。
 */
import {
    fileStemOf,
    isAudioFileName,
    normalizeMatchText,
    uriToLocalPath,
} from '@/utils/media';

import type { CloudFile, CloudListPage } from '@/core/cloudDrive';
import type { MusicItem } from '@/types';

/** 递归遍历上限：防止云盘目录异常大时首页长时间卡在加载态 */
export const CLOUD_FOLDER_LIMIT = 200;
export const CLOUD_SONG_LIMIT = 500;

export interface CloudSongsResult {
    readonly songs: readonly CloudFile[];
    /** 超过遍历上限、只拿到一部分 */
    readonly truncated: boolean;
}

type ListFolder = (parentId: string, marker?: string) => Promise<CloudListPage>;

/**
 * 从根目录广度优先遍历云盘，收集所有可播放音频（文件夹按层展开、单目录翻完所有页）
 * 结果按文件名排序，保证列表顺序稳定
 */
export async function collectCloudSongs(
    list: ListFolder,
    folderLimit: number = CLOUD_FOLDER_LIMIT,
    songLimit: number = CLOUD_SONG_LIMIT,
): Promise<CloudSongsResult> {
    const queue: string[] = ['root'];
    const visited = new Set<string>(queue);
    const songs: CloudFile[] = [];
    let folders = 0;
    let truncated = false;

    while (queue.length > 0) {
        const parentId = queue.shift();
        if (parentId === undefined) {
            break;
        }
        let marker: string | undefined;
        do {
            const page = await list(parentId, marker);
            for (const item of page.items) {
                if (item.isFolder) {
                    if (folders >= folderLimit) {
                        truncated = true;
                        continue;
                    }
                    if (!visited.has(item.id)) {
                        visited.add(item.id);
                        queue.push(item.id);
                        folders += 1;
                    }
                } else if (isAudioFileName(item.name)) {
                    if (songs.length >= songLimit) {
                        truncated = true;
                        continue;
                    }
                    songs.push(item);
                }
            }
            const next = page.nextMarker;
            marker = next && next !== marker ? next : undefined;
        } while (marker !== undefined);
    }

    songs.sort((a, b) => a.name.localeCompare(b.name));
    return { songs, truncated };
}

/** 本地音乐库对比索引：归一化后的标题 + 本地文件名（含/不含扩展名） */
export function buildLocalIndex(
    localMusicList: readonly MusicItem[],
): ReadonlySet<string> {
    const keys = new Set<string>();
    for (const item of localMusicList) {
        const title = normalizeMatchText(item.title);
        if (title !== '') {
            keys.add(title);
            const artist = normalizeMatchText(item.artist);
            if (artist !== '') {
                // 云盘常见命名「歌手 - 歌名」：本地标题是纯歌名，补一条组合键兜住
                keys.add(normalizeMatchText(`${item.artist} - ${item.title}`));
                keys.add(normalizeMatchText(`${item.artist}-${item.title}`));
            }
        }
        const url = item.url;
        if (typeof url !== 'string' || !url.startsWith('file://')) {
            continue;
        }
        const path = uriToLocalPath(url);
        const slash = path.lastIndexOf('/');
        const name = slash >= 0 ? path.slice(slash + 1) : path;
        const full = normalizeMatchText(name);
        if (full !== '') {
            keys.add(full);
        }
        const stem = normalizeMatchText(fileStemOf(name));
        if (stem !== '') {
            keys.add(stem);
        }
    }
    return keys;
}

/** 云盘歌曲是否已在本地音乐库里 */
export function isCloudSongInLocal(
    file: CloudFile,
    localIndex: ReadonlySet<string>,
): boolean {
    const key = normalizeMatchText(fileStemOf(file.name));
    return key !== '' && localIndex.has(key);
}
