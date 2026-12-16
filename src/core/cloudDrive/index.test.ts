import {
    downloadFile as fsDownloadFile,
    exists,
    mkdir,
    read as fsRead,
    stat as fsStat,
    unlink as fsUnlink,
    uploadFiles as fsUploadFiles,
    write as fsWrite,
} from '@dr.pogodin/react-native-fs';
import CryptoJS from 'crypto-js';

import { atomStore } from '@/utils/atomStore';
import { CLOUD_MEDIA_PLATFORM, LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import {
    aliyunCompleteUpload,
    aliyunCreateFolder,
    aliyunCreateSession,
    aliyunCreateUpload,
    aliyunExchangeToken,
    aliyunGetDownloadUrl,
    aliyunGetUserInfo,
    aliyunListFiles,
    aliyunPollQrCode,
    aliyunRequestQrCode,
    USER_AGENT,
} from './aliyunApi';
import { readSliceBase64 } from './chunkReader';
import { cloudTasksAtom } from './store';

import { CloudDrive, CloudDriveError } from '.';

import type { IConfig } from '@/core/config';
import type { ILocalMusic } from '@/core/localMusic';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    CachesDirectoryPath: '/caches',
    exists: jest.fn(),
    mkdir: jest.fn(),
    read: jest.fn(),
    readFile: jest.fn(),
    stat: jest.fn(),
    unlink: jest.fn(),
    uploadFiles: jest.fn(),
    downloadFile: jest.fn(),
    write: jest.fn(),
}));

jest.mock('./chunkReader', () => ({
    readSliceBase64: jest.fn(),
}));

jest.mock('./aliyunApi', () => {
    const { CloudDriveError: Err } = jest.requireActual('./types');
    return {
        aliyunRequestQrCode: jest.fn(),
        aliyunPollQrCode: jest.fn(),
        aliyunExchangeToken: jest.fn(),
        aliyunGetUserInfo: jest.fn(),
        aliyunCreateSession: jest.fn(),
        aliyunListFiles: jest.fn(),
        aliyunGetDownloadUrl: jest.fn(),
        aliyunCreateFolder: jest.fn(),
        aliyunRecycleFile: jest.fn(),
        aliyunCreateUpload: jest.fn(),
        aliyunCompleteUpload: jest.fn(),
        USER_AGENT: 'AliApp(AYSD/5.8.0) test-ua',
        toCloudError: (error: unknown) =>
            error instanceof Err
                ? error
                : new Err(
                      'unknown',
                      error instanceof Error ? error.message : String(error),
                  ),
    };
});

const mockExists = exists as unknown as jest.Mock;
const mockMkdir = mkdir as unknown as jest.Mock;
const mockUploadFiles = fsUploadFiles as unknown as jest.Mock;
const mockDownloadFile = fsDownloadFile as unknown as jest.Mock;
const mockRead = fsRead as unknown as jest.Mock;
const mockStat = fsStat as unknown as jest.Mock;
const mockWrite = fsWrite as unknown as jest.Mock;
const mockUnlink = fsUnlink as unknown as jest.Mock;
const mockReadSlice = readSliceBase64 as unknown as jest.Mock;
const mockRequestQrCode = aliyunRequestQrCode as unknown as jest.Mock;
const mockPollQrCode = aliyunPollQrCode as unknown as jest.Mock;
const mockExchangeToken = aliyunExchangeToken as unknown as jest.Mock;
const mockGetUserInfo = aliyunGetUserInfo as unknown as jest.Mock;
const mockCreateSession = aliyunCreateSession as unknown as jest.Mock;
const mockListFiles = aliyunListFiles as unknown as jest.Mock;
const mockCreateFolder = aliyunCreateFolder as unknown as jest.Mock;
const mockGetDownloadUrl = aliyunGetDownloadUrl as unknown as jest.Mock;
const mockCreateUpload = aliyunCreateUpload as unknown as jest.Mock;
const mockCompleteUpload = aliyunCompleteUpload as unknown as jest.Mock;

/** 内存配置：只实现 CloudDrive 用到的方法，按 key 存值 */
function createFakeConfig(initial: Record<string, unknown> = {}) {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
        get: (key: string) => store.get(key),
        getStored: (key: string) => store.get(key),
        set: (key: string, value: unknown) => {
            if (value === undefined) {
                store.delete(key);
            } else {
                store.set(key, value);
            }
        },
        isValid: () => true,
        subscribe: () => () => {},
        dump: () => Object.fromEntries(store),
    };
}

function createFakeLocalMusic() {
    const addFile = jest.fn();
    return {
        addFile,
        localMusic: { addFile } as unknown as ILocalMusic,
    };
}

const LOGGED_IN = {
    'cloudDrive.aliyun.accessToken': 'access-1',
    'cloudDrive.aliyun.refreshToken': 'refresh-1',
    'cloudDrive.aliyun.accessTokenExpiresAt': Date.now() + 3600_000,
    'cloudDrive.aliyun.userId': 'user-1',
    'cloudDrive.aliyun.driveId': 'drive-1',
    'cloudDrive.aliyun.userName': 'tester',
    'cloudDrive.aliyun.deviceId': 'device-1',
};

const DOWNLOAD_DIR = '/downloads';

function createDrive(initial: Record<string, unknown> = LOGGED_IN) {
    const config = createFakeConfig(initial);
    const { addFile, localMusic } = createFakeLocalMusic();
    const recordDownloaded = jest.fn(() => true);
    const drive = new CloudDrive({
        config: config as unknown as IConfig,
        localMusic,
        getDownloadDir: () => DOWNLOAD_DIR,
        recordDownloaded,
    });
    return { config, drive, addFile, recordDownloaded };
}

function dumpConfig(config: ReturnType<typeof createFakeConfig>) {
    return config.dump();
}

beforeEach(() => {
    jest.clearAllMocks();
    atomStore.set(cloudTasksAtom, []);
    mockMkdir.mockResolvedValue(undefined);
    mockExists.mockResolvedValue(false);
    mockWrite.mockResolvedValue(undefined);
    mockRead.mockResolvedValue('QUJD');
    mockStat.mockResolvedValue({ size: 0 });
    mockUnlink.mockResolvedValue(undefined);
    mockCreateSession.mockResolvedValue(undefined);
});

describe('登录态', () => {
    it('userId 与 refreshToken 齐全才算已登录', () => {
        expect(createDrive().drive.isLoggedIn()).toBe(true);
        expect(
            createDrive({
                'cloudDrive.aliyun.userId': 'user-1',
            }).drive.isLoggedIn(),
        ).toBe(false);
    });

    it('退出登录清掉令牌、账号与设备 id', () => {
        const { config, drive } = createDrive();
        drive.logout();
        const dump = dumpConfig(config);
        expect(dump['cloudDrive.aliyun.accessToken']).toBeUndefined();
        expect(dump['cloudDrive.aliyun.refreshToken']).toBeUndefined();
        expect(dump['cloudDrive.aliyun.userId']).toBeUndefined();
        expect(dump['cloudDrive.aliyun.deviceId']).toBeUndefined();
        expect(drive.isLoggedIn()).toBe(false);
    });
});

describe('扫码登录', () => {
    it('startQrLogin 直接向接口要二维码', async () => {
        mockRequestQrCode.mockResolvedValue({
            qrCodeUrl: 'https://passport.aliyundrive.com/qrcodeCheck.htm?x=1',
            sid: 'sid-1',
        });
        const { drive } = createDrive({});
        await expect(drive.startQrLogin()).resolves.toEqual({
            qrCodeUrl: 'https://passport.aliyundrive.com/qrcodeCheck.htm?x=1',
            sid: 'sid-1',
        });
    });

    it('等待扫码 / 过期不换票', async () => {
        mockPollQrCode.mockResolvedValueOnce({ status: 'waitLogin' });
        mockPollQrCode.mockResolvedValueOnce({ status: 'expired' });
        const { drive } = createDrive({});
        await expect(drive.pollQrLogin('sid')).resolves.toEqual({
            status: 'waitLogin',
        });
        await expect(drive.pollQrLogin('sid')).resolves.toEqual({
            status: 'expired',
        });
        expect(mockExchangeToken).not.toHaveBeenCalled();
    });

    it('扫码确认：换票、生成设备 id、落库并建设备会话', async () => {
        mockPollQrCode.mockResolvedValue({
            status: 'loginSuccess',
            refreshToken: 'refresh-new',
        });
        mockExchangeToken.mockResolvedValue({
            accessToken: 'access-new',
            refreshToken: 'refresh-new',
            expiresIn: 7200,
            userId: 'user-9',
            driveId: 'drive-9',
            userName: '云盘用户',
        });
        const { config, drive } = createDrive({});

        await expect(drive.pollQrLogin('sid-1')).resolves.toEqual({
            status: 'loginSuccess',
        });

        const dump = dumpConfig(config);
        expect(dump['cloudDrive.aliyun.accessToken']).toBe('access-new');
        expect(dump['cloudDrive.aliyun.refreshToken']).toBe('refresh-new');
        expect(dump['cloudDrive.aliyun.userId']).toBe('user-9');
        expect(dump['cloudDrive.aliyun.driveId']).toBe('drive-9');
        expect(dump['cloudDrive.aliyun.userName']).toBe('云盘用户');
        const deviceId = dump['cloudDrive.aliyun.deviceId'];
        expect(typeof deviceId).toBe('string');
        expect(deviceId).toHaveLength(32);
        expect(mockCreateSession).toHaveBeenCalledWith({
            accessToken: 'access-new',
            refreshToken: 'refresh-new',
            deviceId,
        });
        expect(mockGetUserInfo).not.toHaveBeenCalled();
        expect(drive.isLoggedIn()).toBe(true);
    });

    it('令牌响应缺账号信息时补查用户信息', async () => {
        mockPollQrCode.mockResolvedValue({
            status: 'loginSuccess',
            refreshToken: 'refresh-new',
        });
        mockExchangeToken.mockResolvedValue({
            accessToken: 'access-new',
            refreshToken: 'refresh-new',
            expiresIn: 7200,
            userId: '',
            driveId: '',
            userName: '',
        });
        mockGetUserInfo.mockResolvedValue({
            userId: 'user-2',
            driveId: 'drive-2',
            userName: 'nick',
        });
        const { config, drive } = createDrive({});
        await drive.pollQrLogin('sid-1');
        const dump = dumpConfig(config);
        expect(dump['cloudDrive.aliyun.userId']).toBe('user-2');
        expect(dump['cloudDrive.aliyun.driveId']).toBe('drive-2');
        expect(mockGetUserInfo).toHaveBeenCalledTimes(1);
    });

    it('设备会话建立失败不阻断登录', async () => {
        mockPollQrCode.mockResolvedValue({
            status: 'loginSuccess',
            refreshToken: 'refresh-new',
        });
        mockExchangeToken.mockResolvedValue({
            accessToken: 'access-new',
            refreshToken: 'refresh-new',
            expiresIn: 7200,
            userId: 'user-9',
            driveId: 'drive-9',
            userName: '云盘用户',
        });
        mockCreateSession.mockRejectedValue(new Error('session failed'));
        const { drive } = createDrive({});
        await expect(drive.pollQrLogin('sid-1')).resolves.toEqual({
            status: 'loginSuccess',
        });
        expect(drive.isLoggedIn()).toBe(true);
    });
});

describe('令牌续期', () => {
    it('未过期直接用现有 access_token 与设备 id', async () => {
        mockListFiles.mockResolvedValue({ items: [] });
        const { drive } = createDrive();
        await drive.list('root');
        expect(mockListFiles).toHaveBeenCalledWith(
            {
                accessToken: 'access-1',
                refreshToken: 'refresh-1',
                deviceId: 'device-1',
            },
            'drive-1',
            'root',
            undefined,
        );
        expect(mockExchangeToken).not.toHaveBeenCalled();
    });

    it('临近过期先用 refresh_token 续期，并持久化轮换后的令牌', async () => {
        mockExchangeToken.mockResolvedValue({
            accessToken: 'access-2',
            refreshToken: 'refresh-2',
            expiresIn: 7200,
            userId: '',
            driveId: '',
            userName: '',
        });
        mockListFiles.mockResolvedValue({ items: [] });
        const { config, drive } = createDrive({
            ...LOGGED_IN,
            'cloudDrive.aliyun.accessTokenExpiresAt': Date.now() + 10_000,
        });

        await drive.list('root');

        expect(mockExchangeToken).toHaveBeenCalledWith('refresh-1');
        expect(mockListFiles).toHaveBeenCalledWith(
            expect.objectContaining({ accessToken: 'access-2' }),
            'drive-1',
            'root',
            undefined,
        );
        expect(dumpConfig(config)['cloudDrive.aliyun.refreshToken']).toBe(
            'refresh-2',
        );
    });

    it('业务接口返回未授权时强制续期并重试一次', async () => {
        mockListFiles
            .mockRejectedValueOnce(
                new CloudDriveError('unauthorized', 'token 失效'),
            )
            .mockResolvedValueOnce({ items: [] });
        mockExchangeToken.mockResolvedValue({
            accessToken: 'access-3',
            refreshToken: 'refresh-3',
            expiresIn: 7200,
            userId: '',
            driveId: '',
            userName: '',
        });
        const { drive } = createDrive();

        await expect(drive.list('root')).resolves.toEqual({ items: [] });

        expect(mockExchangeToken).toHaveBeenCalledTimes(1);
        expect(mockListFiles).toHaveBeenLastCalledWith(
            expect.objectContaining({ accessToken: 'access-3' }),
            'drive-1',
            'root',
            undefined,
        );
    });

    it('续期被拒时转成「请重新扫码」的未授权错误', async () => {
        mockListFiles.mockRejectedValueOnce(
            new CloudDriveError('unauthorized', 'token 失效'),
        );
        mockExchangeToken.mockRejectedValue(
            new CloudDriveError('api', 'refresh 失效'),
        );
        const { drive } = createDrive();

        await expect(drive.list('root')).rejects.toMatchObject({
            kind: 'unauthorized',
            message: '登录已失效，请重新扫码',
        });
    });
});

describe('播放直链', () => {
    it('返回临时直链、缓存 TTL 与来源头', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/song.flac');
        const { drive } = createDrive();
        await expect(drive.getPlaySource('file-1')).resolves.toEqual({
            url: 'https://cdn.example/song.flac',
            maxAge: 300,
            headers: { Referer: 'https://www.alipan.com/' },
        });
    });
});

describe('下载到本地', () => {
    it('落盘后并入本地音乐库，任务记为完成', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/song.flac');
        mockDownloadFile.mockImplementation((options: any) => {
            options.progress?.({
                bytesWritten: 50,
                contentLength: 100,
            });
            return {
                jobId: 1,
                promise: Promise.resolve({
                    statusCode: 200,
                    bytesWritten: 100,
                }),
            };
        });
        const { drive, addFile } = createDrive();

        const path = await drive.downloadFile({
            id: 'file-1',
            parentId: 'root',
            name: '夜曲.flac',
            isFolder: false,
            size: 100,
            updatedAt: 0,
        });

        expect(path).toBe(`${DOWNLOAD_DIR}/夜曲.flac`);
        expect(mockDownloadFile).toHaveBeenCalledWith(
            expect.objectContaining({
                fromUrl: 'https://cdn.example/song.flac',
                toFile: `${DOWNLOAD_DIR}/夜曲.flac`,
                headers: {
                    Referer: 'https://www.alipan.com/',
                    'User-Agent': USER_AGENT,
                },
            }),
        );
        expect(addFile).toHaveBeenCalledWith({
            item: expect.objectContaining({
                platform: LOCAL_MEDIA_PLATFORM,
                id: CryptoJS.MD5(`${DOWNLOAD_DIR}/夜曲.flac`).toString(),
                title: '夜曲',
            }),
            path: `${DOWNLOAD_DIR}/夜曲.flac`,
            sizeBytes: 100,
            addedAt: expect.any(Number),
        });
        const tasks = atomStore.get(cloudTasksAtom);
        expect(tasks).toHaveLength(1);
        expect(tasks[0]).toMatchObject({
            direction: 'download',
            state: 'done',
            transferred: 100,
            total: 100,
        });
    });

    it('下载完成后记入下载管理（已下载库），携带离线锚点所需的文件信息', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/song.flac');
        mockDownloadFile.mockImplementation(() => ({
            jobId: 1,
            promise: Promise.resolve({
                statusCode: 200,
                bytesWritten: 100,
            }),
        }));
        const { drive, recordDownloaded } = createDrive();

        await drive.downloadFile({
            id: 'file-1',
            parentId: 'root',
            name: '夜曲.flac',
            isFolder: false,
            size: 100,
            updatedAt: 0,
        });

        expect(recordDownloaded).toHaveBeenCalledWith({
            item: expect.objectContaining({
                platform: CLOUD_MEDIA_PLATFORM,
                id: 'file-1',
                title: '夜曲',
            }),
            file: {
                path: `${DOWNLOAD_DIR}/夜曲.flac`,
                extension: 'flac',
                sizeBytes: 100,
                completedAt: expect.any(Number),
                resolvedQuality: 'super',
            },
        });
    });

    it('同名文件已存在时追加序号，不覆盖已有文件', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/song.flac');
        mockExists.mockImplementation((path: string) =>
            Promise.resolve(
                path === `${DOWNLOAD_DIR}/夜曲.flac` ||
                    path === `${DOWNLOAD_DIR}/夜曲 (1).flac`,
            ),
        );
        mockDownloadFile.mockImplementation(() => ({
            jobId: 1,
            promise: Promise.resolve({
                statusCode: 200,
                bytesWritten: 100,
            }),
        }));
        const { drive } = createDrive();

        const path = await drive.downloadFile({
            id: 'file-1',
            parentId: 'root',
            name: '夜曲.flac',
            isFolder: false,
            size: 100,
            updatedAt: 0,
        });

        expect(path).toBe(`${DOWNLOAD_DIR}/夜曲 (2).flac`);
    });

    it('HTTP 失败时抛错、任务记为失败、不入库', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/song.flac');
        mockDownloadFile.mockImplementation(() => ({
            jobId: 1,
            promise: Promise.resolve({ statusCode: 500, bytesWritten: 0 }),
        }));
        const { drive, addFile } = createDrive();

        await expect(
            drive.downloadFile({
                id: 'file-1',
                parentId: 'root',
                name: '夜曲.flac',
                isFolder: false,
                size: 100,
                updatedAt: 0,
            }),
        ).rejects.toMatchObject({ kind: 'api' });

        expect(addFile).not.toHaveBeenCalled();
        const tasks = atomStore.get(cloudTasksAtom);
        expect(tasks[0]).toMatchObject({ state: 'failed' });
    });

    it('大文件按 Range 分片并发下载后合并，带官方 UA', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/big.flac');
        const size = 3 * 1024 * 1024; // 3 片（每片 1MB）
        const partSize = 1024 * 1024;
        mockDownloadFile.mockImplementation(() => ({
            jobId: 1,
            promise: Promise.resolve({
                statusCode: 206,
                bytesWritten: partSize,
            }),
        }));
        // 分片文件在磁盘上的真实大小（合并据此读取，而非 progress 记录）
        mockStat.mockResolvedValue({ size: partSize });
        const { drive } = createDrive();

        const path = await drive.downloadFile({
            id: 'file-big',
            parentId: 'root',
            name: '大文件.flac',
            isFolder: false,
            size,
            updatedAt: 0,
        });

        expect(path).toBe(`${DOWNLOAD_DIR}/大文件.flac`);
        // 3 个 Range 请求并发，均带官方 UA
        expect(mockDownloadFile).toHaveBeenCalledTimes(3);
        const ranges = mockDownloadFile.mock.calls.map(
            (call: any[]) => call[0].headers.Range,
        );
        expect(ranges).toEqual(
            expect.arrayContaining([
                'bytes=0-1048575',
                'bytes=1048576-2097151',
                'bytes=2097152-3145727',
            ]),
        );
        for (const call of mockDownloadFile.mock.calls) {
            expect(call[0].headers['User-Agent']).toBe(USER_AGENT);
        }
        // 分片内容按顺序合并到目标文件
        expect(mockWrite).toHaveBeenCalledWith(
            `${DOWNLOAD_DIR}/大文件.flac`,
            'QUJD',
            0,
            'base64',
        );
        // 临时分片被清理
        expect(mockUnlink).toHaveBeenCalledTimes(3);
        const tasks = atomStore.get(cloudTasksAtom);
        expect(tasks[0]).toMatchObject({
            state: 'done',
            transferred: 3 * 1024 * 1024,
            total: 3 * 1024 * 1024,
        });
    });

    it('超大文件分片数封顶 32 路，避免并发过多', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/huge.flac');
        const size = 200 * 1024 * 1024; // 按 1MB 应切 200 片，封顶 32
        const partSize = Math.ceil(size / 32);
        mockDownloadFile.mockImplementation(() => ({
            jobId: 1,
            promise: Promise.resolve({ statusCode: 206, bytesWritten: partSize }),
        }));
        mockStat.mockResolvedValue({ size: partSize });
        const { drive } = createDrive();

        await drive.downloadFile({
            id: 'file-huge',
            parentId: 'root',
            name: '超大.flac',
            isFolder: false,
            size,
            updatedAt: 0,
        });

        expect(mockDownloadFile).toHaveBeenCalledTimes(32);
    });

    it('服务端忽略 Range（返回 200）时回退单连接下载', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/big.flac');
        const size = 3 * 1024 * 1024;
        mockDownloadFile.mockImplementation(() => ({
            jobId: 1,
            promise: Promise.resolve({
                statusCode: 200, // 服务端忽略 Range
                bytesWritten: size,
            }),
        }));
        const { drive } = createDrive();

        const path = await drive.downloadFile({
            id: 'file-big',
            parentId: 'root',
            name: '大文件.flac',
            isFolder: false,
            size,
            updatedAt: 0,
        });

        expect(path).toBe(`${DOWNLOAD_DIR}/大文件.flac`);
        // 3 个分片失败 + 1 次单连接回退
        expect(mockDownloadFile).toHaveBeenCalledTimes(4);
        expect(mockUnlink).toHaveBeenCalledTimes(3);
    });

    it('分片合并后大小与云端不符时回退单连接，避免入库损坏文件', async () => {
        mockGetDownloadUrl.mockResolvedValue('https://cdn.example/big.flac');
        const size = 3 * 1024 * 1024;
        mockDownloadFile.mockImplementation((options: any) => ({
            jobId: 1,
            promise: Promise.resolve({
                statusCode: options.headers.Range ? 206 : 200,
                bytesWritten: options.headers.Range ? 1024 * 1024 : size,
            }),
        }));
        // 分片磁盘大小偏小：合并后不足 9MB → 触发完整性回退
        mockStat.mockResolvedValue({ size: 1024 });
        const { drive } = createDrive();

        const path = await drive.downloadFile({
            id: 'file-big',
            parentId: 'root',
            name: '大文件.flac',
            isFolder: false,
            size,
            updatedAt: 0,
        });

        expect(path).toBe(`${DOWNLOAD_DIR}/大文件.flac`);
        // 3 个分片 + 1 次单连接回退
        expect(mockDownloadFile).toHaveBeenCalledTimes(4);
        const tasks = atomStore.get(cloudTasksAtom);
        expect(tasks[0]).toMatchObject({
            state: 'done',
            transferred: size,
            total: size,
        });
    });
});

describe('上传固定目录', () => {
    const folderFile = (id: string) => ({
        id,
        parentId: 'root',
        name: 'MusicFree',
        isFolder: true,
        size: 0,
        updatedAt: 0,
    });

    it('根目录已有 MusicFree 文件夹时直接复用并缓存', async () => {
        mockListFiles.mockResolvedValue({ items: [folderFile('folder-1')] });
        const { drive } = createDrive();

        await expect(drive.ensureUploadFolder()).resolves.toBe('folder-1');
        await expect(drive.ensureUploadFolder()).resolves.toBe('folder-1');

        expect(mockCreateFolder).not.toHaveBeenCalled();
        expect(mockListFiles).toHaveBeenCalledTimes(1);
    });

    it('没有时先创建再重新列出取 id', async () => {
        mockListFiles
            .mockResolvedValueOnce({ items: [] })
            .mockResolvedValueOnce({ items: [folderFile('folder-2')] });
        mockCreateFolder.mockResolvedValue(undefined);
        const { drive } = createDrive();

        await expect(drive.ensureUploadFolder()).resolves.toBe('folder-2');

        expect(mockCreateFolder).toHaveBeenCalledWith(
            expect.objectContaining({ accessToken: 'access-1' }),
            'drive-1',
            'root',
            'MusicFree',
        );
        expect(mockListFiles).toHaveBeenCalledTimes(2);
    });

    it('退出登录后缓存失效，重新解析目录', async () => {
        mockListFiles
            .mockResolvedValueOnce({ items: [folderFile('folder-a')] })
            .mockResolvedValueOnce({ items: [folderFile('folder-b')] });
        const { drive, config } = createDrive();

        await expect(drive.ensureUploadFolder()).resolves.toBe('folder-a');
        drive.logout();
        for (const [key, value] of Object.entries(LOGGED_IN)) {
            config.set(key, value);
        }
        await expect(drive.ensureUploadFolder()).resolves.toBe('folder-b');
        expect(mockListFiles).toHaveBeenCalledTimes(2);
    });
});

describe('上传', () => {
    it('秒传命中时不再 PUT，任务直接完成', async () => {
        mockCreateUpload.mockResolvedValue({
            fileId: 'f1',
            uploadId: 'u1',
            parts: [],
            rapidUpload: true,
        });
        const { drive } = createDrive();

        await drive.uploadFile(
            { path: '/local/a.mp3', name: 'a.mp3', size: 10 },
            'root',
        );

        expect(mockCreateUpload).toHaveBeenCalledWith(
            expect.any(Object),
            'drive-1',
            'root',
            'a.mp3',
            10,
            1,
        );
        expect(mockUploadFiles).not.toHaveBeenCalled();
        expect(mockCompleteUpload).not.toHaveBeenCalled();
        expect(atomStore.get(cloudTasksAtom)[0]).toMatchObject({
            direction: 'upload',
            state: 'done',
            transferred: 10,
        });
    });

    it('单片上传：PUT 整文件后调用 complete', async () => {
        mockCreateUpload.mockResolvedValue({
            fileId: 'f2',
            uploadId: 'u2',
            parts: [{ partNumber: 1, uploadUrl: 'https://upload.example/p1' }],
            rapidUpload: false,
        });
        mockCompleteUpload.mockResolvedValue(undefined);
        mockUploadFiles.mockImplementation((options: any) => {
            options.progress?.({
                totalBytesSent: 5,
                totalBytesExpectedToSend: 10,
            });
            return {
                jobId: 2,
                promise: Promise.resolve({ statusCode: 200 }),
            };
        });
        const { drive } = createDrive();

        await drive.uploadFile(
            { path: '/local/a.mp3', name: 'a.mp3', size: 10 },
            'folder-1',
        );

        expect(mockUploadFiles).toHaveBeenCalledWith(
            expect.objectContaining({
                toUrl: 'https://upload.example/p1',
                method: 'PUT',
                binaryStreamOnly: true,
                // 空 Content-Type 覆盖 HttpURLConnection 的自动默认值，避免 OSS 签名不匹配（HTTP 403）
                headers: { 'Content-Type': '' },
                files: [
                    {
                        name: 'a.mp3',
                        filename: 'a.mp3',
                        filepath: '/local/a.mp3',
                    },
                ],
            }),
        );
        expect(mockCompleteUpload).toHaveBeenCalledWith(
            expect.objectContaining({ accessToken: 'access-1' }),
            'drive-1',
            'f2',
            'u2',
            [{ partNumber: 1, uploadUrl: 'https://upload.example/p1' }],
        );
        expect(atomStore.get(cloudTasksAtom)[0]).toMatchObject({
            state: 'done',
            transferred: 10,
        });
    });

    it('超过 10MB 的文件分片上传：切片写临时文件、逐片 PUT、删临时文件后 complete', async () => {
        const partSize = 10_485_759;
        const size = partSize + 100;
        mockCreateUpload.mockResolvedValue({
            fileId: 'f3',
            uploadId: 'u3',
            parts: [
                { partNumber: 1, uploadUrl: 'https://upload.example/p1' },
                { partNumber: 2, uploadUrl: 'https://upload.example/p2' },
            ],
            rapidUpload: false,
        });
        mockCompleteUpload.mockResolvedValue(undefined);
        mockReadSlice.mockResolvedValue('QUJD');
        mockUploadFiles.mockImplementation(() => ({
            jobId: 3,
            promise: Promise.resolve({ statusCode: 200 }),
        }));
        const { drive } = createDrive();

        await drive.uploadFile(
            { path: '/local/big.flac', name: 'big.flac', size },
            'root',
        );

        expect(mockCreateUpload).toHaveBeenCalledWith(
            expect.any(Object),
            'drive-1',
            'root',
            'big.flac',
            size,
            2,
        );
        expect(mockReadSlice).toHaveBeenNthCalledWith(
            1,
            '/local/big.flac',
            0,
            partSize,
            size,
        );
        expect(mockReadSlice).toHaveBeenNthCalledWith(
            2,
            '/local/big.flac',
            partSize,
            100,
            size,
        );
        expect(mockUploadFiles).toHaveBeenCalledTimes(2);
        expect(mockWrite).toHaveBeenCalledTimes(2);
        expect(mockUnlink).toHaveBeenCalledTimes(2);
        expect(mockUploadFiles.mock.calls[0][0].toUrl).toBe(
            'https://upload.example/p1',
        );
        expect(mockUploadFiles.mock.calls[1][0].toUrl).toBe(
            'https://upload.example/p2',
        );
        expect(mockCompleteUpload).toHaveBeenCalledTimes(1);
        expect(atomStore.get(cloudTasksAtom)[0]).toMatchObject({
            state: 'done',
            transferred: size,
            total: size,
        });
    });

    it('上传返回非 2xx 时抛错并标记任务失败', async () => {
        mockCreateUpload.mockResolvedValue({
            fileId: 'f4',
            uploadId: 'u4',
            parts: [{ partNumber: 1, uploadUrl: 'https://upload.example/p1' }],
            rapidUpload: false,
        });
        mockUploadFiles.mockImplementation(() => ({
            jobId: 4,
            promise: Promise.resolve({ statusCode: 403 }),
        }));
        const { drive } = createDrive();

        await expect(
            drive.uploadFile(
                { path: '/local/a.mp3', name: 'a.mp3', size: 10 },
                'root',
            ),
        ).rejects.toMatchObject({ kind: 'api' });
        expect(mockCompleteUpload).not.toHaveBeenCalled();
        expect(atomStore.get(cloudTasksAtom)[0]).toMatchObject({
            state: 'failed',
        });
    });
});
