import { Section, useToast } from '@cherrystudio/ui/components';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { readRouteDiagnostics, clearRouteDiagnostics } from '@/backend/ai/hayal/routeDiagnosticsStore';
import { pickerFallbackLane } from '@/backend/ai/hayal/fallbackPicker';
import { modelRouteReadiness, summarizeModelCatalog } from '@/backend/ai/hayal/catalogReadiness';
import { useModels, useProviders } from '@/frontend/hooks/chat';
import { configuredHayalAlternatives, consentHayalAlternative, clearHayalAlternatives, hayalCredentialEpoch, removeHayalAlternative } from '@/shared/utils/hayalFallbackConsent';
import { grantHayalNextModel, hayalFreeOnly, setHayalFreeOnly, readHayalManualApproval, revokeHayalManualApproval, verifyHayalManualApproval } from '@/shared/utils/hayalSpending';
import { manualPurposeForSetting } from '@/shared/utils/hayalManualApprovalPolicy';
import { resolveProviderConnection } from '@/backend/ai/provider/providerConnection';
import { useTranslation } from 'react-i18next';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  getNextModelSelection,
  MODEL_SETTING_KIND_TITLE_KEYS,
  MODEL_SETTING_KINDS,
  ModelPickerDrawer,
  type ModelPickerModelItem,
  type ModelSettingKind,
  useModelPickerData,
  useModelSettingSelections,
} from '@/frontend/components/ModelPicker';
import { PolicyGroup, PolicySelectItem, withResourcePolicy } from '@/frontend/components/Policy';
import { usePreference } from '@/frontend/data/hooks';
import { capabilityPolicy } from '@/shared/data/managedPolicy';
import type { UniqueModelId } from '@/shared/data/types/model';

import { PreferenceSwitchItem } from '../components/PreferenceSwitchItem';
import { SettingsScrollPage } from '../components/SettingsScrollPage';

const VISIBLE_MODEL_SETTING_KINDS = MODEL_SETTING_KINDS.filter((kind) => kind !== 'naming');

function isFallbackModelVisible(item: ModelPickerModelItem): boolean {
  return pickerFallbackLane(item) !== null;
}

function isNamingModelVisible(item: ModelPickerModelItem): boolean {
  return !item.provider.authMethods?.includes('external-cli');
}

export function useModelSettingsSelectedModels(
  selections: ReturnType<typeof useModelSettingSelections>['selections'],
) {
  const { getModelItem: getImageModel } = useModelPickerData({ modelType: 'image' });
  const { getModelItem: getAgentTextModel } = useModelPickerData({
    modelType: 'text',
    cloudUse: 'agent',
  });
  const { getModelItem: getGeneralTextModel } = useModelPickerData({
    modelType: 'text',
    cloudUse: 'general',
  });
  return useMemo(
    () => ({
      default: getAgentTextModel(selections.default),
      translate: getGeneralTextModel(selections.translate),
      painting: getImageModel(selections.painting),
      naming: getGeneralTextModel(selections.naming),
    }),
    [getAgentTextModel, getGeneralTextModel, getImageModel, selections],
  );
}

function ModelSettingsView() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { saveSelections, selections } = useModelSettingSelections();
  const [isNamingEnabled, setIsNamingEnabled] = usePreference('agent.session_naming.enabled');
  const openProviderSetup = useOpenProviderSetup('/settings/model');
  const [isSaving, setIsSaving] = useState(false);
  const [isNamingSaving, setIsNamingSaving] = useState(false);
  const selectedModels = useModelSettingsSelectedModels(selections);
  const [activeKind, setActiveKind] = useState<ModelSettingKind>();
  const [routeHistory, setRouteHistory] = useState(readRouteDiagnostics);
  useFocusEffect(useCallback(() => { setRouteHistory(readRouteDiagnostics()); }, []));
  const [freeOnly, setFreeOnly] = useState(hayalFreeOnly);
  const [manualApproval, setManualApproval] = useState(readHayalManualApproval);
  useFocusEffect(useCallback(() => {
    const refresh = () => {
      setFreeOnly(hayalFreeOnly());
      const next = readHayalManualApproval();
      setManualApproval(previous => previous?.id === next?.id ? previous : next);
    };
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, []));
  const { models: catalogModels, modelsQuery, refetch: refreshCatalogModels } = useModels();
  const { providers: catalogProviders, providersQuery, refetch: refreshCatalogProviders } = useProviders();
  const catalog = useMemo(() => summarizeModelCatalog(catalogProviders, catalogModels), [catalogProviders, catalogModels]);
  const catalogError = !!(modelsQuery.error || providersQuery.error);
  const catalogReady = !catalogError && modelsQuery.data !== undefined && providersQuery.data !== undefined;
  useEffect(() => {
    if (!manualApproval || !catalogReady) return;
    const provider = catalogProviders.find(row => row.id === manualApproval.providerId);
    const model = catalogModels.find(row => row.id === manualApproval.modelId);
    let current = true;
    const expire = () => {
      if (current && readHayalManualApproval()?.id === manualApproval.id) { revokeHayalManualApproval(); setManualApproval(null); }
    };
    try {
      if (!provider || !model) expire();
      else void verifyHayalManualApproval(manualApproval, provider, model, resolveProviderConnection(provider, model), manualApproval.purpose).catch(expire);
    } catch { expire(); }
    return () => { current = false; };
  }, [manualApproval, catalogReady, catalogModels, catalogProviders]);
  const [fallbackPicker,setFallbackPicker]=useState(false);
  const [fallbackChoices,setFallbackChoices]=useState(configuredHayalAlternatives);
  useFocusEffect(useCallback(() => { setFallbackChoices(configuredHayalAlternatives()); }, []));
  useFocusEffect(useCallback(() => {
    const timer = setInterval(() => setFallbackChoices(configuredHayalAlternatives()), 5000);
    return () => clearInterval(timer);
  }, []));
  const closeModelPicker = useCallback(() => {setActiveKind(undefined);setFallbackPicker(false);}, []);
  const handleAddProvider = useCallback(() => {
    setActiveKind(undefined);setFallbackPicker(false);
    openProviderSetup();
  }, [openProviderSetup]);
  const saveModelSelection = useCallback(
    (kind: ModelSettingKind, modelId: UniqueModelId | null) => {
      if (isSaving) {
        return;
      }

      setIsSaving(true);
      setActiveKind(undefined);
      void saveSelections({ [kind]: modelId })
        .then(() => {
          toast.show({ label: t('settings.model.saved'), variant: 'success' });
        })
        .catch(() => {
          toast.show({ label: t('settings.model.saveFailed'), variant: 'danger' });
        })
        .finally(() => setIsSaving(false));
    },
    [isSaving, saveSelections, t, toast],
  );
  const requestManualApproval = useCallback((kind: ModelSettingKind, item: ModelPickerModelItem, onGranted?: () => void) => {
    if (hayalFreeOnly()) { Alert.alert(t('hayalManual.title'), t('hayalManual.freeMode')); return; }
    if (item.provider.authType === 'api-key' && item.provider.apiKeys.filter(key => key.isEnabled).length > 1) {
      Alert.alert(t('hayalManual.title'), t('hayalManual.oneKey')); return;
    }
    try {
      const connection = resolveProviderConnection(item.provider, item.model);
      const epoch = hayalCredentialEpoch(item.provider.id);
      const purpose = manualPurposeForSetting(kind);
      const origin = new URL(connection.baseUrl).origin;
      Alert.alert(t('hayalManual.title'), `${item.provider.name} · ${item.model.name}\n${t(`hayalManual.scope.${purpose}`)} · ${origin}\n${t('hayalManual.warning')}`, [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('hayalManual.approve'), onPress: () => {
          void grantHayalNextModel(item.provider, item.model, connection, purpose, epoch)
            .then(approval => { setManualApproval(approval); onGranted?.(); })
            .catch(() => Alert.alert(t('hayalManual.title'), t('hayalManual.changed')));
        } },
      ]);
    } catch { Alert.alert(t('hayalManual.title'), t('hayalManual.changed')); }
  }, [t]);
  const handleModelSelect = useCallback(
    (item: ModelPickerModelItem) => {
      if (fallbackPicker) {
        const wire=item.model.apiModelId??item.model.modelId;
        const preset=item.provider.presetProviderId??item.provider.id;
        const lane = pickerFallbackLane(item);
        if(lane!=='zai'&&lane!=='groq'){Alert.alert('Alternatif ücretsiz doğrulama','Yalnızca resmî ücretsiz GLM Flash / Groq GPT-OSS hesabı, resmî HTTPS adresi ile bu aşamada otomatik alternatif olabilir. OpenRouter aynı kota havuzunda tekrar denenmez.');return;}
        const keys=item.provider.apiKeys.filter(k=>k.isEnabled);
        if(item.provider.authType!=='api-key'||keys.length!==1){Alert.alert(t('hayalFallback.oneKey'));return;}
        let credentialEpoch:string;
        try{credentialEpoch=hayalCredentialEpoch(item.provider.id);}catch{Alert.alert(t('hayalFallback.changed'));return;}
        Alert.alert('Sonraki kamuya açık metin için alternatif onayı', `${item.provider.name} · ${item.model.name}
Hesabının ücretsiz planında olduğunu, ücretli harcama kapalı olduğunu ve SONRAKİ konuşmanın tamamının bu sağlayıcıya gönderilebileceğini onaylıyor musun? Dosya, sunucu bilgisi, gizli veri veya kişisel konuşma kullanma. Yalnız 429 kota reddinde, ilk anlamlı model cevabından önce, en çok iki alternatif; 10 dakika geçerli.`, [
          {text:'İptal',style:'cancel'},
          {text:'Bir konuşma için onayla',onPress:()=>{try{consentHayalAlternative({providerId:item.provider.id,presetId:preset,modelId:item.model.modelId,wireModelId:wire,name:item.model.name,lane,keyId:keys[0].id,credentialEpoch});setFallbackChoices(configuredHayalAlternatives());setFallbackPicker(false);}catch{Alert.alert('Alternatif kaydedilemedi');}}},
        ]);
        return;
      }
      if (!activeKind) return;
      const selected = getNextModelSelection(selections[activeKind], item.modelId);
      if (selected === null) { saveModelSelection(activeKind, null); return; }
      const readiness = modelRouteReadiness(item.provider, item.model);
      if (readiness === 'primary' && activeKind !== 'painting') { saveModelSelection(activeKind, selected); return; }
      if (readiness === 'needs-key') { Alert.alert(t('hayalCatalog.missingKeys'), t('hayalCatalog.primaryMissing')); return; }
      if (readiness === 'inactive') { Alert.alert(t('hayalCatalog.error'), t('hayalCatalog.refresh')); return; }
      requestManualApproval(activeKind, item, () => saveModelSelection(activeKind, item.modelId));
    },
    [activeKind, fallbackPicker, requestManualApproval, saveModelSelection, selections, t],
  );
  const changeNamingEnabled = async (value: boolean) => {
    if (isNamingSaving || isSaving) return;
    setIsNamingSaving(true);
    try {
      await setIsNamingEnabled(value);
    } catch {
      toast.show({ label: t('settings.model.naming.saveFailed'), variant: 'danger' });
    } finally {
      setIsNamingSaving(false);
    }
  };
  const items = useMemo(
    () =>
      VISIBLE_MODEL_SETTING_KINDS.map((kind: ModelSettingKind) => {
        const item = selectedModels[kind];

        return {
          key: kind,
          disabled: isSaving,
          empty: !selections[kind],
          label: t(MODEL_SETTING_KIND_TITLE_KEYS[kind]),
          onPress: () => setActiveKind(kind),
          value:
            item?.model.name ??
            t(selections[kind] ? 'settings.model.unavailable' : 'settings.select.placeholder'),
          valueLeading: item ? (
            <ModelAvatar model={item.model} provider={item.provider} />
          ) : undefined,
        };
      }),
    [isSaving, selectedModels, selections, t],
  );
  const selectedModelId = activeKind ? selections[activeKind] : null;
  const namingModelItem = selectedModels.naming;

  return (
    <>
      <SettingsScrollPage gap="section" headerProps={{ title: t('settings.pages.model.title') }}>
        <PolicyGroup layout="sections">
          <Section title={t('hayalCatalog.title')} footer={t('hayalCatalog.localOnly')}>
            {catalogReady && <Section.Item label={t('hayalCatalog.providers')} description={t('hayalCatalog.providerCount', { total: catalog.providerCount, enabled: catalog.enabledProviderCount })} />}
            {catalogReady && <Section.Item label={t('hayalCatalog.models')} description={t('hayalCatalog.modelCount', { total: catalog.catalogModelCount, enabled: catalog.activeModelCount })} />}
            {catalogReady && <Section.Item label={t('hayalCatalog.primary')} description={t(catalog.primaryConfigured ? 'hayalCatalog.primaryConfigured' : 'hayalCatalog.primaryMissing')} />}
            {catalogReady && <Section.Item label={t('hayalCatalog.alternatives')} description={catalog.alternativeLanes.length ? t('hayalCatalog.alternativeCount', { count: catalog.alternativeLanes.length, lanes: catalog.alternativeLanes.map(lane => lane === 'zai' ? 'GLM Flash' : 'Groq GPT-OSS').join(' · ') }) : t('hayalCatalog.none')} />}
            {catalogReady && <Section.Item label={t('hayalCatalog.missingKeys')} description={String(catalog.needsKeyCount)} />}
            {catalogReady && <Section.Item label={t('hayalCatalog.manual')} description={String(catalog.manualModelCount)} />}
            {!catalogReady && <Section.Item label={t(catalogError ? 'hayalCatalog.error' : 'hayalCatalog.loading')} />}
            <Section.Item label={t('hayalCatalog.refresh')} onPress={() => { void Promise.all([refreshCatalogProviders(), refreshCatalogModels()]); }} />
            <Section.Item label={t('hayalCatalog.setup')} onPress={handleAddProvider} />
          </Section>
          <Section footer="Ücretsiz varsayılan koruma. Tüm modeller listede kalır; doğrulanmamış/ücretli model için kesin model başına tek istek onayı gerekir.">
            <Section.SwitchItem
              label="Yalnız ücretsiz model"
              value={freeOnly}
              onValueChange={(next) => {
                if (next) { setHayalFreeOnly(true); setFreeOnly(true); setManualApproval(null); return; }
                Alert.alert('El ile model onayı', 'Ücretli veya kotası bilinmeyen modeller sağlayıcı hesabınıza ücret yansıtabilir. Otomatik ücretli geçiş yok. Her model isteği ayrıca onay gerektirir.', [
                  { text: 'Vazgeç', style: 'cancel' },
                  { text: 'El ile onay moduna geç', onPress: () => { setHayalFreeOnly(false); setFreeOnly(false); setManualApproval(null); } },
                ]);
              }}
              testID="hayalai-free-only"
            />
          </Section>
          <Section title={t('hayalManual.title')} footer={t('hayalManual.hint')}>
            <Section.Item label={t(manualApproval ? 'hayalManual.pending' : 'hayalManual.none')}
              description={manualApproval ? `${t(`hayalManual.scope.${manualApproval.purpose}`)} · ${catalogModels.find(model => model.id === manualApproval.modelId)?.name ?? t('hayalManual.unavailable')} · ${t('hayalManual.expiry', { time: new Date(manualApproval.expiresAt).toLocaleTimeString() })}` : undefined} />
            {manualApproval && <Section.Item label={t('hayalManual.revoke')} onPress={() => { revokeHayalManualApproval(); setManualApproval(null); }} />}
            {!freeOnly && MODEL_SETTING_KINDS.map(kind => {
              const item = selectedModels[kind];
              if (!item || modelRouteReadiness(item.provider, item.model) === 'primary') return null;
              return <Section.Item key={`approve:${kind}`} label={t('hayalManual.renew', { purpose: t(`hayalManual.scope.${manualPurposeForSetting(kind)}`) })}
                description={`${item.provider.name} · ${item.model.name}`} onPress={() => requestManualApproval(kind, item)} />;
            })}
          </Section>
          <Section footer="Yalnız sonraki kamuya açık metin konuşması için kota reddinde onaylı GLM/Groq alternatifleri. Dosya/araç/kişisel içerik gönderilmez. Ücretli otomatik alternatif kapalı.">
            <Section.Item label="Ücretsiz kota alternatifi seç" onPress={()=>setFallbackPicker(true)} />
            {fallbackChoices.map(choice=>(
              <Section.Item key={choice.lane}
                label={t('hayalFallback.approved',{model:choice.name})}
                description={t('hayalFallback.expiry',{time:new Date(choice.expiresAt).toLocaleTimeString()})}
                onPress={()=>Alert.alert(t('hayalFallback.revoke'),t('hayalFallback.revokeHint'),[
                  {text:t('hayalFallback.cancel'),style:'cancel'},
                  {text:t('hayalFallback.revoke'),style:'destructive',onPress:()=>{removeHayalAlternative(choice.lane);setFallbackChoices(configuredHayalAlternatives());}},
                ])}
              />
            ))}
            {fallbackChoices.length>0?<Section.Item label={t('hayalFallback.clearAll')} onPress={()=>Alert.alert(t('hayalFallback.clearAll'),t('hayalFallback.revokeHint'),[
              {text:t('hayalFallback.cancel'),style:'cancel'},
              {text:t('hayalFallback.clearAll'),style:'destructive',onPress:()=>{clearHayalAlternatives();setFallbackChoices([]);}},
            ])}/>:<Section.Item label={t('hayalFallback.none')}/>}
          </Section>
          <Section footer="Yalnızca onaylı ücretsiz kota yönlendirmesinin son 20 yerel sonucu. Konuşma, anahtar, hesap ve model kimliği kaydedilmez. Satırlar benzersiz görev veya sağlayıcı kota ölçümü değildir.">
            <Section.Item label="Kota yönlendirme geçmişini yenile" onPress={() => setRouteHistory(readRouteDiagnostics())} />
            {routeHistory.map((r, i) => (
              <Section.Item key={i} label={`${({complete:'Tamamlandı',partial:'Kısmi cevap',blocked:'Engellendi',uncertain:'Belirsiz',accepted:'Kabul edildi',pending:'Bekliyor',running:'Sürüyor'})[r.state]} · ${r.lane === 'other' ? 'Diğer' : r.lane}`}
                description={`${new Date(r.minute * 60000).toLocaleString()} · ${r.attempts} deneme · ${r.quotaRejected} kota reddi`} />
            ))}
            {routeHistory.length === 0 ? <Section.Item label="Henüz kaydedilmiş yönlendirme yok" /> : (
              <Section.Item label="Yerel geçmişi temizle" onPress={() => Alert.alert('Kota geçmişi', 'Yerel tanılama kayıtları silinsin mi? Görev checkpoint kayıtları korunur.', [
                { text: 'Vazgeç', style: 'cancel' },
                { text: 'Temizle', style: 'destructive', onPress: () => { try { clearRouteDiagnostics(); setRouteHistory(readRouteDiagnostics()); } catch { Alert.alert('Geçmiş temizlenemedi'); } } },
              ])} />
            )}
          </Section>
          <Section>
            {items.map(({ key, ...item }) => (
              <PolicySelectItem field="defaultModel" key={key} {...item} />
            ))}
          </Section>
          <Section>
            <Section.SwitchItem
              locked={false}
              disabled={isNamingSaving || isSaving}
              label={t('settings.model.naming.enabled')}
              onValueChange={(value) => {
                void changeNamingEnabled(value);
              }}
              testID="settings-session-naming"
              value={isNamingEnabled}
            />
            <PolicySelectItem
              field="defaultModel"
              disabled={!isNamingEnabled || isNamingSaving || isSaving}
              label={t('settings.model.naming.title')}
              onPress={() => setActiveKind('naming')}
              testID="settings-session-naming-model"
              value={namingModelItem?.model.name ?? t('settings.model.naming.useDefault')}
              valueLeading={
                namingModelItem ? (
                  <ModelAvatar model={namingModelItem.model} provider={namingModelItem.provider} />
                ) : undefined
              }
            />
            {selections.naming !== null ? (
              <Section.Item
                disabled={!isNamingEnabled || isNamingSaving || isSaving}
                label={t('settings.model.naming.useDefault')}
                onPress={() => saveModelSelection('naming', null)}
                testID="settings-session-naming-use-default"
              />
            ) : null}
          </Section>
          <Section footer={t('settings.model.subagent.hint')}>
            <PreferenceSwitchItem
              preferenceKey="agent.subagents.enabled"
              labelKey="settings.model.subagent.enabled"
              failedKey="settings.model.saveFailed"
              testID="settings-subagents-enabled"
            />
          </Section>
        </PolicyGroup>
      </SettingsScrollPage>
      {activeKind || fallbackPicker ? (
        <ModelPickerDrawer
          cloudUse={activeKind === 'default' ? 'agent' : 'general'}
          isModelVisible={fallbackPicker ? isFallbackModelVisible : activeKind === 'naming' ? isNamingModelVisible : undefined}
          loginReturnTo="/settings/model"
          modelType={activeKind === 'painting' ? 'image' : 'text'}
          open
          onAddProvider={handleAddProvider}
          onClose={closeModelPicker}
          onSelect={handleModelSelect}
          selectedModelId={selectedModelId}
          title={fallbackPicker?'Ücretsiz kota alternatifi':t(MODEL_SETTING_KIND_TITLE_KEYS[activeKind!])}
        />
      ) : null}
    </>
  );
}

/** Enterprise sync writes these preferences; the organization owns the choice. */
export default withResourcePolicy(ModelSettingsView, () => capabilityPolicy('modelSettings'));
