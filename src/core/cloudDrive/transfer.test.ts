import {
    downloadFile as fsDownloadFile,
    read as fsRead,
    stat as fsStat,
    unlink as fsUnlink,
    write as fsWrite,
} from '@dr.pogodin/react-native-fs';

import { downloadFileFast } from './transfer';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(),
    mkdir: jest.fn(),
    read: jest.fn(),
    stat: jest.fn(),
    unlink: jest.fn(),
    uploadFiles: jest.fn(),
    downloadFile: jest.fn(),
    write: jest.fn(),
}));

const mockDownloadFile = fsDownloadFile as unknown as jest.Mock;
const mockRead = fsRead as unknown as jest.Mock;
const mockStat = fsStat as unknown as jest.Mock;
const mockWrite = fsWrite as unknown as jest.Mock;
const mockUnlink = fsUnlink as unknown as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    mockRead.mockResolvedValue('QUJD');
    mockWrite.mockResolvedValue(undefined);
    mockUnlink.mockResolvedValue(undefined);
});

describe('downloadFileFast 分片进度节流', () => {
    it('多路并发回调聚合后节流，最终仍上报完整进度', async () => {
        const partSize = 1024 * 1024;
        const totalSize = partSize * 3;
        mockStat.mockResolvedValue({ size: partSize });
        mockDownloadFile.mockImplementation((options: any) => {
            // 每片高频回调 20 次，模拟 32 路并发时聚合前的回调风暴
            for (let n = 1; n <= 20; n += 1) {
                options.progress?.({ bytesWritten: n, contentLength: partSize });
            }
            return {
                jobId: 1,
                promise: Promise.resolve({
                    statusCode: 206,
                    bytesWritten: partSize,
                }),
            };
        });
        const onProgress = jest.fn();

        await downloadFileFast({
            url: 'https://cdn.example/big.flac',
            targetPath: '/downloads/big.flac',
            totalSize,
            headers: {},
            progressIntervalMs: 300,
            onProgress,
        });

        // 3 片 × 20 次 = 60 次原始回调，聚合节流后只剩首帧 + 合并完成帧
        expect(mockDownloadFile).toHaveBeenCalledTimes(3);
        expect(onProgress.mock.calls.length).toBeLessThan(10);
        expect(onProgress).toHaveBeenLastCalledWith({
            bytesWritten: totalSize,
            contentLength: totalSize,
        });
    });
});
