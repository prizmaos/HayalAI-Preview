import { Button, Image, Spinner, Typography } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RouteHeader } from '@/frontend/appShell/header';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';

import { localComparisonImage } from '../utils/paintingImageComparison';

/** Read-only two-image comparison; managed local raster files are resolved again
 * when opened, never requested from a provider. Both viewports use contain. */
export function PaintingImageComparison({
  pair,
  topInset,
  onBack,
}: {
  pair: readonly [string, string];
  topInset: number;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { bottom, left, right } = useSafeAreaInsets();
  const [reversed, setReversed] = useState(false);
  const [stacked, setStacked] = useState(false);
  const [width, setWidth] = useState(0);
  const order = reversed ? [pair[1], pair[0]] : pair;
  const sideBySide = !stacked && width >= 320;
  const paneWidth = Math.max(1, sideBySide ? (width - 12) / 2 : width);
  const paneHeight = Math.min(430, Math.max(200, paneWidth));
  return (
    <View className="absolute inset-0 z-50 bg-background" testID="painting-compare-view">
      <RouteHeader title={t('painting.compare.title')} onBack={onBack} />
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingTop: topInset + 12,
          paddingBottom: bottom + 16,
          paddingLeft: left + 16,
          paddingRight: right + 16,
          gap: 12,
        }}
      >
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm" variant="secondary" onPress={() => setReversed((value) => !value)}>
            <Button.Label>{t('painting.compare.swap')}</Button.Label>
          </Button>
          {width >= 320 ? (
            <Button size="sm" variant="secondary" onPress={() => setStacked((value) => !value)}>
              <Button.Label>{t(stacked ? 'painting.compare.sideBySide' : 'painting.compare.stacked')}</Button.Label>
            </Button>
          ) : null}
        </View>
        <View
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={{ flexDirection: sideBySide ? 'row' : 'column', gap: 12 }}
        >
          {width > 0 ? order.map((id, index) => (
            <ComparisonPane key={id} id={id} width={paneWidth} height={paneHeight} label={index === 0 ? 'A' : 'B'} />
          )) : null}
        </View>
        <Button variant="secondary" size="lg" onPress={onBack}>
          <Button.Label>{t('common.back')}</Button.Label>
        </Button>
      </ScrollView>
    </View>
  );
}

function ComparisonPane({ id, width, height, label }: {
  id: string; width: number; height: number; label: string;
}) {
  const { t, i18n } = useTranslation();
  const result = useResolvedFile(id);
  const file = result.data;
  const uri =
    file && file.entry.id === id &&
    localComparisonImage({ fileEntryId: file.entry.id, mediaType: file.entry.mediaType, uri: file.uri })
      ? file.uri : undefined;
  const [failed, setFailed] = useState<string>();
  const [size, setSize] = useState<{ uri: string; width: number; height: number }>();
  const dimensions = uri && uri !== failed && size?.uri === uri ? size : undefined;
  const numberFormat = new Intl.NumberFormat(i18n.resolvedLanguage);
  return (
    <View style={{ width, gap: 6 }}>
      <Typography.Body>{label} · {file?.entry.filename ?? t('painting.compare.unavailable')}</Typography.Body>
      <View className="overflow-hidden rounded-xl bg-secondary items-center justify-center" style={{ width, height }}>
        {result.isLoading ? (
          <Spinner accessibilityLabel={t('painting.compare.loading')} accessibilityRole="progressbar" />
        ) : uri && failed !== uri ? (
          <Image
            key={uri}
            source={uri}
            accessibilityLabel={file?.entry.filename ?? label}
            contentFit="contain"
            allowDownscaling
            cachePolicy="memory"
            style={{ width, height }}
            onError={() => setFailed(uri)}
            onLoad={({ source }) => {
              if (source.width > 0 && source.height > 0) {
                setSize({ uri, width: source.width, height: source.height });
              }
            }}
          />
        ) : (
          <Typography.Description>{t('painting.compare.unavailable')}</Typography.Description>
        )}
      </View>
      {dimensions ? <Typography.Description>{dimensions.width} × {dimensions.height} px</Typography.Description> : null}
      {uri && file ? (
        <Typography.Description>{file.entry.mediaType} · {numberFormat.format(file.entry.size)} B</Typography.Description>
      ) : null}
      {!result.isLoading && (!uri || failed === uri) ? (
        <Button size="sm" variant="secondary" onPress={() => {
          setFailed(undefined);
          void result.refetch();
        }}>
          <Button.Label>{t('common.retry')}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
