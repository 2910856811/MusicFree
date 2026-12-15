import { CLOUD_MEDIA_PLATFORM } from '@/utils/media';

import {
    fileStemOf,
    isAudioFileName,
    splitEntries,
    toCloudMusicItem,
} from './files';

import type { CloudFile } from '@/core/cloudDrive';

function file(overrides: Partial<CloudFile> & { name: string }): CloudFile {
    return {
        id: overrides.name,
        parentId: 'root',
        isFolder: false,
        size: 0,
        updatedAt: 0,
        ...overrides,
    };
}

describe('isAudioFileName', () => {
    it.each(['song.mp3', 'song.FLAC', 'a.b.m4a', 'x.opus'])(
        '%s 是音频',
        name => {
            expect(isAudioFileName(name)).toBe(true);
        },
    );

    it.each(['cover.jpg', 'video.mp4', 'noext', 'trailing.', '.mp3'])(
        '%s 不是音频',
        name => {
            expect(isAudioFileName(name)).toBe(false);
        },
    );
});

describe('fileStemOf', () => {
    it('去掉最后一个扩展名', () => {
        expect(fileStemOf('a.b.flac')).toBe('a.b');
    });

    it('无扩展名或隐藏文件名原样返回', () => {
        expect(fileStemOf('noext')).toBe('noext');
        expect(fileStemOf('.mp3')).toBe('.mp3');
    });
});

describe('splitEntries', () => {
    it('文件夹在前、歌曲在后，各自按名称升序，其他文件丢弃', () => {
        const result = splitEntries([
            file({ name: 'b.mp3' }),
            file({ name: 'cover.jpg' }),
            file({ name: 'Zeta', isFolder: true }),
            file({ name: 'alpha', isFolder: true }),
            file({ name: 'a.flac' }),
        ]);
        expect(result.folders.map(item => item.name)).toEqual([
            'alpha',
            'Zeta',
        ]);
        expect(result.songs.map(item => item.name)).toEqual([
            'a.flac',
            'b.mp3',
        ]);
    });

    it('空列表返回两个空数组', () => {
        expect(splitEntries([])).toEqual({ folders: [], songs: [] });
    });
});

describe('toCloudMusicItem', () => {
    it('身份是云盘文件 id，标题去掉扩展名，平台走云盘常量', () => {
        const item = toCloudMusicItem(
            file({ id: 'file-1', name: '夜曲.flac', size: 123 }),
        );
        expect(item).toEqual({
            platform: CLOUD_MEDIA_PLATFORM,
            id: 'file-1',
            title: '夜曲',
            artist: '',
            album: '',
            artwork: '',
            duration: 0,
        });
    });
});
