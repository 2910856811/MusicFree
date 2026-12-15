/**
 * 二维码渲染：本地矩阵画成 Svg（深色模块合成一条 Path，浅底 + 静区）
 * 颜色取主题里恒定的黑白令牌（knob / shadow），深浅主题下都保持高对比可扫
 */
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

import { useColors } from '@/design';

import { qrMatrixOf } from '../lib/qrMatrix';

/** 四周静区宽度（模块数）：规范要求至少 4 个模块，扫码识别更稳 */
const QUIET_ZONE_MODULES = 4;

interface QrCodeProps {
    /** 要编码的内容（授权页 URL） */
    content: string;
    /** 渲染边长（dp） */
    size: number;
    accessibilityLabel?: string;
}

export function QrCode({ content, size, accessibilityLabel }: QrCodeProps) {
    const colors = useColors();
    const { size: modules, path } = useMemo(() => {
        const matrix = qrMatrixOf(content);
        let d = '';
        for (let row = 0; row < matrix.size; row += 1) {
            for (let col = 0; col < matrix.size; col += 1) {
                if (matrix.isDark(row, col)) {
                    d += `M${col + QUIET_ZONE_MODULES} ${
                        row + QUIET_ZONE_MODULES
                    }h1v1h-1z`;
                }
            }
        }
        return { size: matrix.size, path: d };
    }, [content]);

    const total = modules + QUIET_ZONE_MODULES * 2;
    return (
        <Svg
            width={size}
            height={size}
            viewBox={`0 0 ${total} ${total}`}
            accessible={accessibilityLabel !== undefined}
            accessibilityLabel={accessibilityLabel}
        >
            <Rect width={total} height={total} fill={colors.knob} />
            <Path d={path} fill={colors.shadow} />
        </Svg>
    );
}
