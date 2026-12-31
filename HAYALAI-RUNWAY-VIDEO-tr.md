# HayalAI video adaptörü — Runway (kaynak önizleme)

**Resmî güncel video API:** Runway Dev, Seedance 2.5, text-to-video. Google Gemini Developer API'deki Veo 3.1 Preview 22 Ekim 2026 tarihinde kapatılmış, Google yeni Omni Flash modelini öneriyor. OpenAI Videos API/Sora 2 Eylül 2026 tarihinde emekliye ayrılmış. Bu nedenle eski Veo veya Sora uç noktaları kullanılmıyor.

Kaynaklar (27 Aralık 2026):
- [Runway resmî text-to-video örneği](https://docs.dev.runwayml.com/guides/using-the-api/#text-to-video-without-an-input-image)
- [Runway API referansı](https://docs.dev.runwayml.com/api/) ve [görev sorgusu](https://docs.dev.runwayml.com/api-details/sdks/)
- [Güncel fiyatlandırma](https://docs.dev.runwayml.com/guides/pricing/) ve [hesap/kredi kurulumu](https://docs.dev.runwayml.com/guides/setup/)
- [Geçici çıktı adresleri](https://docs.dev.runwayml.com/assets/outputs/)
- [Google video API güncel durumu](https://aistudio.google.com/docs/video)
- [OpenAI API emekliye ayrılan özellikler](https://developers.openai.com/api/docs/deprecations)

## Desteklenen kesin istek
Yalnız metin, model seedance2_5, 1280:720, 5 saniye, bir görev. POST https://api.dev.runwayml.com/v1/text_to_video; X-Runway-Version 2024-11-06 ve kullanıcının kendi Runway Bearer anahtarı. Sağlayıcının resmî tablolarında 720p 30 kredi/saniye, 5s için 150 kredi (0,01 USD/kredi ile yaklaşık 1,50 USD; fiyat ve hesap uygunluğu değişebilir). Ücretlidir; bir hesap için asgari 10 USD kredi şartı resmî kurulum belgesinde belirtilir. Kaynak doğrudan kredi almaz, otomatik ödeme yok. Sağlayıcıdaki gerçek harcama/kota engelleri ve fiyat kullanıcı tarafından doğrulanmalıdır.

İstekten önce **kesin model, süre, oran, kendi hesabı, tam metin ve en az 150 kredi bütçesi** 10 dakika içinde kullanıcı tarafından onaylanmalıdır. Dosya veya URL yükleme, başka sağlayıcıya yönlendirme, başka model veya süre yok. Modelin kendi üretici özelliği bu pakette çağrılmadı. Bütçe rezervi yerel güvenlik sınırıdır; sağlayıcı fatura garantisi değildir.

## Asenkron iş güvenliği
- Runway resmî üretim POST isteği için idempotency garantisi belgelerde bulunmadığı için tekrar POST yapılmaz. Durum, ağdan önce yerel kalıcı depoda submitting olarak yazılır.
- Kabul edilen UUID iş kimliği saklanır; yeniden açmada yalnız GET /v1/tasks/{id} sorgulanır. En az 5 saniye aralık + hata/429 Retry-After geri çekilme. 5xx/aktarım kesilmesi/geçersiz kabul yanıtı uncertain; aynı görev ikinci kez gönderilmez. 401/402/403/429 reddinde otomatik alternatif yok. Önceden kabul edilmiş FAILED iş tekrar üretilmez. Yeni iş yalnız ayrı kullanıcı onayıyla ileride oluşturulabilir.
- Başarılı GET çıktısı geçici imzalı URL'dir. URL veya üretim metni, gizli anahtar, dosya içeriği checkpoint'e saklanmaz. Açık kullanıcı indirmesinde resmî çıktılar belgesindeki örnek CDN hostu ve MP4 doğrulaması uygulanır; diğer CDN hostları fail-closed (sağlayıcı panelinden alınması gerekir). İndirirken API anahtarı gönderilmez; redirect kapalı, en çok 32 MiB, 30 saniye timeout, MP4 ftyp doğrulaması. Yerel dosya sink'i taskId ile idempotent olmalıdır; gerçek native dosya sink'i/oynatıcı ve video ekranı henüz bağlanmadı.
- Çıktı güvenliği ve sağlayıcı kuralları her gerçek kullanımda geçerlidir. Video oluşturma veya medya indirme işlemi bu geliştirmede denenmedi.

## Dosyalar / test
runwayVideo.ts gerçek sabit HTTP adaptörü, tek gönderimli kontrolcü ve yerel bellek test deposu. runwayVideoStore.ts cihaz-local MMKV meta veri deposu (tek JS runtime; dağıtık kilit değildir). runWay API anahtarının güvenli sağlanması için kullanıcı hesabına bağlı KeyPort, gerçek uygulama tarafından enjekte edilir. Bu sürümde ekran, hesap anahtarı formu, video iş panosu, dosya çıkışı veya oynatıcıya entegre edilmedi; paket yalnız kaynak/çevrimdışı test.

node --experimental-strip-types --test hayalai-tests/runway-video.test.mjs
7 test: kesin ücret/metin onayı, sabit uç nokta, tek POST, kabul edilen işin yeniden açılması ve poll, belirsiz gönderim/429/auth duruşu, backoff, MP4 ve anahtarsız güvenli CDN indirme mock'u, bilinmeyen CDN reddi. Gerçek HTTP çağrısı veya ücret yok.
