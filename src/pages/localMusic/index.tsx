import {
    DrawerActions,
    useFocusEffect,
    useNavigation,
} from '@react-navigation/native';
import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { AppBar } from '@/components/layout/AppBar';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { useLocalMusicList, useScanStatus } from '@/core/localMusic';
import { useBackAction } from '@/hooks/useBackAction';
import { useT } from '@/i18n';
import { stash } from '@/infra/stash';
import { MusicBar } from '@/widgets/MusicBar';

import { LocalMusicLibrary } from './components/LocalMusicLibrary';
import { PermissionGate } from './components/PermissionGate';
import { useLibraryInPane } from './hooks/useLibraryInPane';
import { useLibraryOverflowMenu } from './hooks/useLibraryOverflowMenu';
import { useRescanActive } from './hooks/useRescanActive';
import { useStorageReadAccess } from './hooks/useStorageReadAccess';
import {
    libraryViewAtom,
    rescanRequestedAtom,
    selectedCollectionAtom,
} from './store';

/**
 * 页面形态：home = 首页（抽屉菜单 + "歌曲"标题，无返回）；page = 独立本地音乐页（标准返回）
 * 两者共用同一套权限门 / 扫描状态机 / 曲库视图，仅头部导航语义不同
 */
export type LocalMusicVariant = 'home' | 'page';

/**
 * 已授权分支：AppBar 带有库更多菜单（重新扫描 / 清空库）+ 库编排
 * overflow hook 仅此挂载——未授权时不订阅 libraryAtom，省去无谓的惰性 hydrate + 全库校验/排序
 */
function GrantedLibrary({ variant }: { variant: LocalMusicVariant }) {
    const t = useT();
    const back = useBackAction();
    const navigation = useNavigation();
    const setRescanRequested = useSetAtom(rescanRequestedAtom);
    const rescanActive = useRescanActive();
    const status = useScanStatus();
    const scanning = status === 'enumerating' || status === 'scanning';
    const view = useAtomValue(libraryViewAtom);
    const musicList = useLocalMusicList();
    /*
     * 分栏形态不走「纸 + 单列限宽」那套：PaperPane 的文档写明「分栏页与网格页不用」，
     * 顶栏的 contentWidth 同理——单列页用它把行内内容对齐到内容列，分栏页没有那一列
     */
    const inPane = useLibraryInPane();

    // 重扫控制台态：← 与硬件返回都「放弃重扫回列表」（清请求、不退页）；旧库一直在、仅被控制台覆盖
    useFocusEffect(
        useCallback(() => {
            if (!rescanActive) {
                return;
            }
            const sub = BackHandler.addEventListener(
                'hardwareBackPress',
                () => {
                    setRescanRequested(false);
                    return true;
                },
            );
            return () => sub.remove();
        }, [rescanActive, setRescanRequested]),
    );

    // 库内搜索：列表快照含插件私有字段、不可靠序列化 → 存 stash 只传 ticket
    const openSearch = useCallback(() => {
        const ticket = stash({
            musicList: [...musicList],
            itemOptionsSource: { kind: 'localLibrary' },
            title: variant === 'home' ? t('home.title') : t('localMusic.title'),
        });
        navigation.navigate('SearchInList', { ticket });
    }, [musicList, t, navigation, variant]);

    // 首页形态：右上角图标进全局搜索音乐页；库内搜索退到更多菜单，避免两个放大镜并列
    const openGlobalSearch = useCallback(() => {
        navigation.navigate('SearchPage');
    }, [navigation]);

    // 首页把库内搜索放进 overflow；独立本地音乐页保持原样（右上角即库内搜索）
    const overflow = useLibraryOverflowMenu(
        variant === 'home' ? openSearch : undefined,
    );

    // 首页形态：leading 是抽屉菜单（导航器为 Drawer），与独立页的返回语义互斥
    // 独立页扫描中不给返回箭头（取消统一走进度页按钮 / 硬件返回、均二次确认，避免 ← 绕过确认后台留扫描）
    // 独立页重扫态 ← 放弃重扫回列表；否则普通退页
    const leading =
        variant === 'home'
            ? {
                  icon: 'menu' as const,
                  label: t('home.a11y.openDrawer'),
                  onPress: () =>
                      navigation.dispatch(DrawerActions.openDrawer()),
              }
            : scanning
            ? undefined
            : rescanActive
            ? {
                  icon: 'chevron-left' as const,
                  label: t('common.back'),
                  onPress: () => setRescanRequested(false),
              }
            : back;

    // 首页右上角常驻「搜索音乐」小图标（进全局搜索页），与当前 Tab / 是否有库无关；
    // 独立本地音乐页保持原逻辑：搜索只在「全部」页给，其余 Tab 的搜索在各集合详情页内
    const searchAction =
        variant === 'home'
            ? {
                  icon: 'search' as const,
                  label: t('home.searchPrompt'),
                  onPress: openGlobalSearch,
              }
            : !scanning &&
              !rescanActive &&
              view === 'all' &&
              musicList.length > 0
            ? {
                  icon: 'search' as const,
                  label: t('common.search'),
                  onPress: openSearch,
              }
            : undefined;
    return (
        <>
            <AppBar
                title={variant === 'home' ? t('home.title') : t('localMusic.title')}
                leading={leading}
                contentWidth={inPane ? undefined : 'list'}
                actions={searchAction ? [searchAction] : undefined}
                overflow={scanning || rescanActive ? undefined : overflow}
            />
            {inPane ? (
                <View style={styles.content}>
                    <LocalMusicLibrary />
                </View>
            ) : (
                <PaperPane width="list">
                    <View style={styles.content}>
                        <LocalMusicLibrary />
                    </View>
                </PaperPane>
            )}
        </>
    );
}

/**
 * 本地音乐页 / 首页共用壳：权限门 + 库编排
 * 未授权显示用途说明并跳系统设置；已授权进 GrantedLibrary
 * status 为 undefined 时正在查询权限，内容槽留空不闪任何态
 * 底部安全区由 MusicBar 独占（Screen edges 不含 bottom），避免与 MusicBar 自身 inset 叠加
 */
export default function LocalMusicScreen({
    variant = 'page',
}: {
    variant?: LocalMusicVariant;
}) {
    const t = useT();
    const back = useBackAction();
    const navigation = useNavigation();
    const { status, requesting, request } = useStorageReadAccess();
    const setRescanRequested = useSetAtom(rescanRequestedAtom);
    const setLibraryView = useSetAtom(libraryViewAtom);
    const setSelectedCollection = useSetAtom(selectedCollectionAtom);

    // 离开页面时复位模块级 atom（重扫请求、Tab 选择态、分栏选中集合），避免残留到下次进入
    useEffect(
        () => () => {
            setRescanRequested(false);
            setLibraryView('all');
            setSelectedCollection(null);
        },
        [setRescanRequested, setLibraryView, setSelectedCollection],
    );

    return (
        <Screen edges={[]}>
            {status === 'granted' ? (
                <GrantedLibrary variant={variant} />
            ) : (
                <>
                    <AppBar
                        title={
                            variant === 'home'
                                ? t('home.title')
                                : t('localMusic.title')
                        }
                        leading={
                            variant === 'home'
                                ? {
                                      icon: 'menu',
                                      label: t('home.a11y.openDrawer'),
                                      onPress: () =>
                                          navigation.dispatch(
                                              DrawerActions.openDrawer(),
                                          ),
                                  }
                                : back
                        }
                        contentWidth="list"
                    />
                    <View style={styles.content}>
                        {status === undefined ? null : (
                            <PermissionGate
                                requesting={requesting}
                                onGrant={request}
                                onDismiss={
                                    variant === 'home'
                                        ? undefined
                                        : () => navigation.goBack()
                                }
                            />
                        )}
                    </View>
                </>
            )}
            <MusicBar />
        </Screen>
    );
}

const styles = StyleSheet.create({
    content: {
        flex: 1,
    },
});
