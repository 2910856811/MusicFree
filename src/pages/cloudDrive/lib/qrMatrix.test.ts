import { qrMatrixOf } from './qrMatrix';

describe('qrMatrixOf', () => {
    it('按内容生成方阵，且存在深色模块', () => {
        const matrix = qrMatrixOf(
            'https://openapi.alipan.com/oauth/authorize?x=1',
        );
        expect(matrix.size).toBeGreaterThanOrEqual(21);
        let dark = 0;
        for (let row = 0; row < matrix.size; row += 1) {
            for (let col = 0; col < matrix.size; col += 1) {
                if (matrix.isDark(row, col)) {
                    dark += 1;
                }
            }
        }
        expect(dark).toBeGreaterThan(0);
    });

    it('同一内容生成的矩阵一致，不同内容不同', () => {
        const a = qrMatrixOf('content-a');
        const b = qrMatrixOf('content-a');
        const c = qrMatrixOf('content-b');
        const cells = (matrix: ReturnType<typeof qrMatrixOf>) => {
            const out: boolean[] = [];
            for (let row = 0; row < matrix.size; row += 1) {
                for (let col = 0; col < matrix.size; col += 1) {
                    out.push(matrix.isDark(row, col));
                }
            }
            return out;
        };
        expect(cells(a)).toEqual(cells(b));
        expect(cells(a)).not.toEqual(cells(c));
    });
});
