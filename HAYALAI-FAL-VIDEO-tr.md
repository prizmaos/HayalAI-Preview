# HayalAI ikinci video sağlayıcısı — sunucu tarafı taslağı

Kling 2.6 Pro, fal üzerinden, yalnız 5 saniye, 16:9, ses kapalı, güvenlik denetimi açık. 27 Aralık 2026 doküman fiyatı saniyede $0.07, tahmini $0.35. Bu fiyat bir sağlayıcı garantisi değildir; bütçe doğrulaması ve kesin ayrı iş onayı zorunlu. Resmi kaynaklar:
- https://fal.ai/models/fal-ai/kling-video/v2.6/pro/text-to-video/api
- https://fal.ai/docs/api-reference/inference-api
- https://fal.ai/docs/documentation/model-apis/pricing

fal mobil/tarayıcı istemcisi için sunucu proxy'si öneriyor; bu nedenle falVideoServer.ts bağımsız, mock-testli sunucu transport/controller kaynağıdır. Henüz native Video Studio'ya veya çalışan bir sunucuya bağlı değildir. Kullanıcıya etkin bir sağlayıcı gibi sunulmaz. Proxy için kullanıcı hesap yetkilendirmesi, kalıcı ve atomik görev store implementasyonu, anahtar saklama, güvenli API, bütçe/kota yönetimi, idempotency, rate limit ve cihaz testi hâlâ gerekli. Runway 720p çıktısının tam eşdeğeri olduğu iddia edilmez; fal bu endpointte çözünürlük seçimi sunmuyor.

Bir önceki Runway isteği kabul edilmediyse ve kesin kota reddi ise yalnız ayrı model seçimi önerilebilir; otomatik ücretli geçiş yok. Aynı iş kimliği bir kez POST edilir, belirsizlik halinde asla tekrar gönderilmez. Poll için sağlayıcının döndürdüğü URL'ler sabit host/path ve request ID ile kontrol edilir. Auth CDN'ye gönderilmez, yönlendirme yok, 32 MB MP4 sınırı ve yeniden indirme hesabı doğrulaması mevcut. Prompt, credential ve video locator kalıcı state'e yazılmaz; sadece sabit kuyruk bağlantıları ve iş metadata. Fal'in sonuç saklama süresi sınırlıdır; yeniden indirme garanti edilmez. Sonuç alınamazsa yeni ücretli iş başlatılmaz.

Testler mock HTTP fixture, gerçek video üretimi, API key, harcama ve canlı proxy yok.

## Sunucu proxy sözleşmesi (entegre batch 3)
falVideoProxy.ts yalnız sunucu için POST /v1/video/submit, /poll ve /result handler fabrikasıdır; canlı servis değildir. Oturum doğrulama, dağıtık hesap/işlem limiti ve atomik, doğrulanmış tek kullanımlık onay tüketimi dışarıdan zorunlu enjekte edilir. Hesap istemciden alınmaz; sınırlı JSON ve alanlar, opak durum, hesaba bağlı poll/download. Gerçek auth, bütçe/ödeme ve kalıcı store uygulanmadan monte edilmeyecek; mobil stüdyo hâlâ yalnız Runway. Testler mock olup ücret, API veya dağıtım içermez.

## Yerel kalıcı depolama (entegre batch 4)
`server/hayalai/falDurableStore.mjs` Node 24 SQLite adaptörüdür; Metro/Expo mobil paketine dahil edilmez. Tek sunucuda aynı özel 0700 dizin ve sahibi olan 0600 SQLite dosyası paylaşan süreçler için SQLite işlemleri atomiktir. Onay kimliği, hesap, iş, prompt SHA-256 ve süre eşleştirmesiyle tek kullanımlık tüketim yapılır; ham prompt ve anahtar saklanmaz. Yalnız doğrulanmış gerçek bütçe/fiyat ve açık kullanıcı onayından SONRA güvenilir sunucu tarafı `recordVerifiedApproval` çağırabilir; bir mobil self-approval endpointi yoktur. Bu yöntem kendi başına bütçe doğrulamaz veya ödeme rezervasyonu sağlamaz.

Aynı iş için süreçler arası kalıcı mutex, POST öncesi diske yazılan claim, izinli durum geçişleri, değişmez hesap/iş/sağlayıcı kimliği, işlem başına 60 saniyelik kalıcı hesap sınırı (3 submit, 40 poll, 8 result). Bir süreç ölürse kilit otomatik açılmaz, yeniden POST yapılmaz; operatör hizmetleri güvenle durdurup sağlayıcı durumu ve veritabanı kaydını çevrimdışı uzlaştırmadan müdahale etmemeli. Çoklu host/dağıtık depolama henüz desteklenmez. Veritabanı gizli dizinde tutulmalı ve erişim/retention/back-up kuralları gerçek dağıtım öncesinde tanımlanmalı. Oturum doğrulama, açık onay arayüzü/bütçe servisi, mobil bağlantı ve canlı dağıtım aşaması hâlâ yapılmadı. Testler geçici özel SQLite dosyaları ve sahte HTTP ile çalışır, gerçek sağlayıcı çağrısı/ücret yok.

## İş geçmişi (entegre batch 5)
Sunucu tarafındaki yeni, isteğe bağlı POST /v1/video/history yolu, oturumdan türetilen hesaba özel ve en fazla 20 kayıtlık imleçli iş geçmişi döndürür. Ayrı kalıcı limit (20/dakika), sağlayıcıdan tekrar istek olmadan mevcut iş durumunu/ayrılmış tutarı/sonuç bulunabilirliğini gösterir. Hesap, sağlayıcı iş kimliği, bağlantılar, prompt ve anahtar dönmez. Yeni gönderim veya ödeme oluşturmaz. İstemci bağlantısı, gerçek auth ve bütçe servisi hâlâ gerekli; yerel test dışında çalıştırılmadı.
