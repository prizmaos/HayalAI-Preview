import {
  ContentState,
  EmptyIllustration,
  Gallery,
  type GalleryCardProps,
} from '@cherrystudio/ui/components';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { SearchRow } from '@/frontend/components/InlineSearch';
import {
  areAllSelected,
  orderedSelection,
  useSelectionActions,
  useSelectionState,
} from '@/frontend/components/Selection';
import {
  type PaintingBoardCard,
  usePaintingBoardCards,
  usePaintingBoards,
} from '@/frontend/data/paintings/usePaintings';
import { useSharePaintingBoards } from '@/frontend/hooks/painting';
import { useDebouncedValue } from '@/frontend/hooks/useDebouncedValue';
import { PAINTING_BOARD_SEARCH_MAX } from '@/shared/utils/paintingBoardSearch';

import { PaintingTemplateStrip } from './PaintingTemplateStrip';

export function PaintingBoardList({ bottomInset }: { bottomInset: number }) {
  const { t, i18n } = useTranslation();
  const { isEditing, selectedIds } = useSelectionState();
  const { enterEditing, selectIds, toggleAll, toggleId } = useSelectionActions();
  const { share, isSharing } = useSharePaintingBoards();
  const shareBoard = useCallback(
    (id: string) => {
      void share([id]);
    },
    [share],
  );
  const selectBoard = useCallback(
    (id: string) => {
      enterEditing();
      selectIds([id]);
    },
    [enterEditing, selectIds],
  );
  const router = useRouter();
  const isFocused = useIsFocused();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const layout = useOptionalNavigationShellLayout();
  const dockClearance = layout?.restingDockClearance ?? 0;
  const effectiveBottomInset = Math.max(bottomInset, dockClearance);
  const isWideUnfolded = windowClass === 'wide' && !(fold && !isAcross(fold));
  const [searchText, setSearchText] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const trimmedSearch = searchText.trim();
  const settledSearch = useDebouncedValue(trimmedSearch, 200);
  const effectiveSearch = !trimmedSearch ? '' : submittedSearch === trimmedSearch ? submittedSearch : settledSearch;
  const isSearchPending = effectiveSearch !== trimmedSearch;
  const handleSearchChange = useCallback((value: string) => {
    setSubmittedSearch('');
    setSearchText(value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, PAINTING_BOARD_SEARCH_MAX));
  }, []);
  const boards = usePaintingBoards(effectiveSearch || undefined);
  const { cards } = usePaintingBoardCards(isSearchPending ? [] : boards.boards);
  const boardIds = useMemo(() => cards.map((card) => card.board.id), [cards]);
  const visibleSelection = orderedSelection(selectedIds, boardIds);
  const allSelected = areAllSelected(selectedIds, boardIds);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }),
    [language],
  );
  const openBoard = useCallback(
    (boardId: string) => router.push({ params: { boardId }, pathname: '/paintings' }),
    [router],
  );
  const getCard = useCallback(
    (card: PaintingBoardCard): GalleryCardProps => {
      const { id, title, updatedAt } = card.board;
      return {
        title,
        meta: t('painting.home.boardMeta', {
          count: card.paintingCount,
          date: dateFormatter.format(new Date(updatedAt)),
        }),
        active: isFocused,
        cells: card.cells,
        moreCount: card.moreCount,
        selected: isEditing ? selectedIds.has(id) : undefined,
        selectLabel: t('library.selection.start'),
        onSelect: () => selectBoard(id),
        onPress: () => (isEditing ? toggleId(id) : openBoard(id)),
        testID: `painting-board-${id}`,
        menuLabel: t('common.more'),
        items: [
          {
            id: 'share',
            label: t('common.share'),
            disabled: isSharing,
            onPress: () => shareBoard(id),
          },
        ],
      };
    },
    [
      dateFormatter,
      isEditing,
      isFocused,
      isSharing,
      openBoard,
      selectBoard,
      selectedIds,
      shareBoard,
      t,
      toggleId,
    ],
  );
  return (
    <Gallery
      items={cards}
      getCard={getCard}
      keyExtractor={boardKey}
      title={t(trimmedSearch ? 'painting.home.searchResults' : 'painting.home.boards')}
      wide={isWideUnfolded}
      bottomInset={effectiveBottomInset}
      header={
        <>
          {!trimmedSearch && <PaintingTemplateStrip />}
          <SearchRow
            value={searchText}
            onChangeText={handleSearchChange}
            onSubmit={() => setSubmittedSearch(trimmedSearch)}
            placeholder={t('painting.home.searchPlaceholder')}
            disabled={isEditing}
            maxLength={PAINTING_BOARD_SEARCH_MAX}
            testID="painting-board-search"
          />
        </>
      }
      selection={
        isEditing
          ? {
              toggleDisabled: boardIds.length === 0,
              disabled: visibleSelection.length === 0,
              applying: isSharing,
              onToggleAll: () => toggleAll(boardIds),
              onConfirm: () => { if (visibleSelection.length) void share(visibleSelection); },
              confirmLabel: t('common.share'),
              toggleLabel: t(
                allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll',
              ),
            }
          : undefined
      }
      testID="painting-board-list"
      onEndReached={isSearchPending || boards.isLoading ? undefined : boards.loadMore}
      loadingMoreLabel={!isSearchPending && boards.isLoadingMore ? t('painting.home.loadingMore') : undefined}
      loading={isSearchPending || boards.isLoading}
      error={
        !isSearchPending && boards.error ? (
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void boards.refresh() }}
            title={t('painting.home.loadFailed')}
          />
        ) : undefined
      }
      empty={
        <ContentState.Empty
          icon={<EmptyIllustration scene="creation" size="section" />}
          testID="painting-boards-empty"
          title={t(trimmedSearch ? 'painting.home.searchEmpty' : 'painting.home.empty')}
        />
      }
    />
  );
}

function boardKey(card: PaintingBoardCard) {
  return card.board.id;
}
