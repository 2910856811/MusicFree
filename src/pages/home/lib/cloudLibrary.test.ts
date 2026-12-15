import {
    buildLocalIndex,
    collectCloudSongs,
    isCloudSongInLocal,
} from './cloudLibrary';

import type { CloudFile, CloudListPage } from '@/core/cloudDrive';
import type { MusicItem } from '@/types';

function cloudFile(
    overrides: Partial<CloudFile> & { name: string },
): CloudFile {
    return {
        id: overrides.name,
        parentId: 'root',
        isFolder: false,
        size: 0,
        updatedAt: 0,
        ...overrides,
    };
}

function localItem(overrides: Partial<MusicItem>): MusicItem {
    return {
        platform: '本地',
        id: overrides.id ?? 'id',
        title: overrides.title ?? '',
        artist: '',
        album: '',
        artwork: '',
        duration: 0,
        ...overrides,
    };
}

describe('collectCloudSongs', () => {
    it('递归文件夹、翻页并只收集音频', async () => {
        const pages: Record<string, CloudListPage> = {
            'root:undefined': {
                items: [
                    cloudFile({ id: 'f1', name: '专辑', isFolder: true }),
                    cloudFile({ id: 's1', name: 'b.mp3' }),
                    cloudFile({ id: 'img', name: 'cover.jpg' }),
                ],
                nextMarker: 'm2',
            },
            'root:m2': {
                items: [cloudFile({ id: 's2', name: 'a.flac' })],
            },
            'f1:undefined': {
                items: [cloudFile({ id: 's3', name: 'c.m4a' })],
            },
        };
        const list = jest.fn(async (parentId: string, marker?: string) => {
            const page = pages[`${parentId}:${marker}`];
            if (!page) {
                throw new Error(`unexpected ${parentId}:${marker}`);
            }
            return page;
        });
        const result = await collectCloudSongs(list);
        expect(result.truncated).toBe(false);
        expect(result.songs.map(file => file.name)).toEqual([
            'a.flac',
            'b.mp3',
            'c.m4a',
        ]);
    });

    it('超过上限时截断并标记', async () => {
        const items = Array.from({ length: 5 }, (_, i) =>
            cloudFile({ id: `s${i}`, name: `song${i}.mp3` }),
        );
        const list = jest.fn(async () => ({ items }));
        const result = await collectCloudSongs(list, 10, 2);
        expect(result.songs).toHaveLength(2);
        expect(result.truncated).toBe(true);
    });

    it('文件夹 id 重复不会重复遍历', async () => {
        const list = jest.fn(async (parentId: string) =>
            parentId === 'root'
                ? {
                      items: [
                          cloudFile({ id: 'f1', name: 'A', isFolder: true }),
                          cloudFile({ id: 'f1', name: 'A2', isFolder: true }),
                      ],
                  }
                : { items: [] },
        );
        await collectCloudSongs(list);
        expect(list).toHaveBeenCalledTimes(2);
    });
});

describe('本地库对比', () => {
    it('按标题或本地文件名匹配（忽略大小写与空白）', () => {
        const index = buildLocalIndex([
            localItem({
                title: '晴天',
                url: 'file:///music/%E6%99%B4%E5%A4%A9.flac',
            }),
            localItem({
                title: 'Song B',
                url: 'file:///music/Song%20B.mp3',
            }),
        ]);
        expect(
            isCloudSongInLocal(cloudFile({ name: '晴天.flac' }), index),
        ).toBe(true);
        expect(
            isCloudSongInLocal(cloudFile({ name: 'songb.MP3' }), index),
        ).toBe(true);
        expect(
            isCloudSongInLocal(cloudFile({ name: '七里香.mp3' }), index),
        ).toBe(false);
    });

    it('非 file:// 的本地条目只按标题匹配', () => {
        const index = buildLocalIndex([
            localItem({
                title: 'Only Title',
                url: 'https://example.com/a.mp3',
            }),
        ]);
        expect(
            isCloudSongInLocal(cloudFile({ name: 'only title.mp3' }), index),
        ).toBe(true);
    });

    it('匹配「歌手 - 歌名」形式的云盘文件名', () => {
        const index = buildLocalIndex([
            localItem({
                title: '晴天',
                artist: '周杰伦',
                url: 'file:///music/%E6%99%B4%E5%A4%A9.flac',
            }),
        ]);
        expect(
            isCloudSongInLocal(
                cloudFile({ name: '周杰伦 - 晴天.flac' }),
                index,
            ),
        ).toBe(true);
    });
});
