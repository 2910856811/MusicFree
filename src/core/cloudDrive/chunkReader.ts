/**
 * 分片读取本地文件：返回 [position, position + length) 区间的 base64
 *
 * rn-fs 的 JS 封装没导出原生 read(path, length, position)，这里按模块名取同一原生模块；
 * 原生模块缺席（如单测环境）时退回整文件 base64 切片——调用方保证分片大小是 3 的倍数，
 * 这样每片在 base64 串里恰好按 4 字符对齐。
 */
import { readFile } from '@dr.pogodin/react-native-fs';
import { TurboModuleRegistry } from 'react-native';

import type { TurboModule } from 'react-native';

interface FsSliceModule extends TurboModule {
    read(path: string, length: number, position: number): Promise<string>;
}

let cachedModule: FsSliceModule | null | undefined;

function sliceModule(): FsSliceModule | null {
    if (cachedModule === undefined) {
        try {
            cachedModule =
                TurboModuleRegistry.get<FsSliceModule>('ReactNativeFs') ?? null;
        } catch {
            cachedModule = null;
        }
    }
    return cachedModule;
}

/** 读取 path 从 position 起 length 字节的 base64；totalSize 供无原生模块时定位末片 */
export async function readSliceBase64(
    path: string,
    position: number,
    length: number,
    totalSize: number,
): Promise<string> {
    if (length <= 0) {
        return '';
    }
    const native = sliceModule();
    if (native) {
        return native.read(path, length, position);
    }
    const whole = await readFile(path, 'base64');
    const start = (position / 3) * 4;
    const end =
        position + length >= totalSize
            ? whole.length
            : ((position + length) / 3) * 4;
    return whole.slice(start, end);
}
