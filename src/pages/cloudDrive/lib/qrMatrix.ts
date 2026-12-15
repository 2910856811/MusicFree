/**
 * 二维码矩阵：把授权页 URL 编成 N×N 明暗模块（纯计算，不涉及渲染）
 * 用纯 JS 的 qrcode-generator 本地生成，离线可用、不依赖外部图片服务
 */
import qrcode from 'qrcode-generator';

/** 纠错级别：授权链接不长，M 级（约 15% 容错）足够且码点不密 */
const ERROR_CORRECTION = 'M';

/** 二维码矩阵：size×size 个模块，isDark(row, col) 判定该模块是否为深色 */
export interface QrMatrix {
    readonly size: number;
    readonly isDark: (row: number, col: number) => boolean;
}

/** 二维码内容 → 模块矩阵（版本号 0 = 按内容长度自动选） */
export function qrMatrixOf(content: string): QrMatrix {
    const qr = qrcode(0, ERROR_CORRECTION);
    qr.addData(content);
    qr.make();
    const size = qr.getModuleCount();
    return { size, isDark: (row, col) => qr.isDark(row, col) };
}
