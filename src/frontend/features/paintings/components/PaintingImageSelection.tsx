import { ImageSelectionGrid } from '@cherrystudio/ui/components';
import { useHeaderInset } from '@cherrystudio/ui/layout';
import { usePreventRemove } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { FileEntryPreview } from '@/frontend/components/FileEntryPreview';
import { orderedSelection, toggleSelection } from '@/frontend/components/Selection';

import { comparisonPair, toggleComparisonSelection } from '../utils/paintingImageComparison';
import { PaintingImageComparison } from './PaintingImageComparison';

export function PaintingImageSelection({
  fileIds,
  initialId,
  mode = 'share',
  onClose,
  onShare,
}: {
  fileIds: readonly string[];
  initialId?: string;
  mode?: 'share' | 'compare';
  onClose(): void;
  onShare(ids: readonly string[]): void;
}) {
  const { t } = useTranslation();
  const [snapshot] = useState(() => [...new Set(fileIds)]);
  const ids = useMemo(() => mode === 'compare' ? [...new Set(fileIds)] : snapshot, [fileIds, mode, snapshot]);
  const [isComparing, setIsComparing] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initialId && ids.includes(initialId) ? [initialId] : []),
  );
  const topInset = useHeaderInset(useHeaderHeight(), 'selection');
  const toggle = useCallback(
    (id: string) => setSelected((current) => mode === 'compare'
      ? toggleComparisonSelection(current, id, ids)
      : toggleSelection(current, id)),
    [ids, mode],
  );
  const back = useCallback(() => {
    if (isComparing) setIsComparing(false);
    else onClose();
  }, [isComparing, onClose]);
  useFocusedBackPress(back);
  usePreventRemove(true, back);
  const pair = useMemo(() => comparisonPair(selected, ids), [selected, ids]);
  useEffect(() => {
    if (isComparing && !pair) setIsComparing(false);
  }, [isComparing, pair]);
  if (isComparing && pair) {
    return <PaintingImageComparison pair={pair} topInset={topInset} onBack={back} />;
  }
  const allSelected = selected.size === ids.length;
  return (
    <ImageSelectionGrid
      ids={ids}
      selected={selected}
      onToggle={toggle}
      topInset={topInset}
      header={
        <RouteHeader
          title={t(mode === 'compare' ? 'painting.compare.title' : 'sharing.selectImages')}
          selection={{ onExit: onClose, selectedCount: selected.size }}
        />
      }
      getLabel={(index) => t('sharing.selectImage', { index: index + 1 })}
      renderImage={renderImage}
      actions={{
        toggleLabel: t(mode === 'compare' ? 'common.clear' : allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll'),
        confirmLabel: t(mode === 'compare' ? 'painting.compare.selectTwo' : 'common.share'),
        disabled: mode === 'compare' ? !pair : !selected.size,
        toggleDisabled: mode === 'compare' && !selected.size,
        onToggleAll: () => setSelected(mode === 'compare' || allSelected ? new Set() : new Set(ids)),
        onConfirm: () => {
          if (mode === 'compare') {
            if (pair) setIsComparing(true);
          } else if (selected.size) {
            onShare(orderedSelection(selected, ids));
          }
        },
      }}
    />
  );
}

function renderImage(id: string, size: number) {
  return <FileEntryPreview entryId={id} size={size} />;
}
